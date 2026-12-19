import { mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import {
	defaultOptions,
	type MockUser,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions, type GroupsConfig } from "../config.ts";
import { connect, type Connection } from "../db/client.ts";
import { serverFetch } from "../http/fetch.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	account,
	group,
	session,
	user,
	userGroupSync,
} from "../db/schema/index.ts";
import { dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { UserEvents } from "./events.ts";
import {
	createGroups,
	type GroupsOptions,
	type TokenCipher,
} from "./groups.ts";
import { createProvider } from "./provider.ts";

const database = await useTestDatabase();
const clock = new FakeClock("2026-12-03T10:00:00Z");
const SCOPE = "openid profile email offline_access";
let mock: RunningMockOidc;
let a: Connection;
let b: Connection;
let dbConfig: ReturnType<typeof configFor>["db"];

/** A cipher that marks what it encrypted, so the tests see that stored tokens are encrypted. */
const cipher: TokenCipher = {
	encrypt: async (token) => `enc:${token}`,
	decrypt: async (token) => token.replace(/^enc:/, ""),
};

const recorded: [string, unknown][] = [];
const events: UserEvents = {
	userCreated: (tx, payload) => void recorded.push(["user.created", payload]),
	userUpdated: (tx, payload) => void recorded.push(["user.updated", payload]),
	userDeleted: (tx, payload) => void recorded.push(["user.deleted", payload]),
	groupChanged: (tx, payload) => void recorded.push(["group.changed", payload]),
};
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const CONFIG: GroupsConfig = {
	claim: "groups",
	source: "access_token",
	adminGroup: "admin",
	refreshIntervalSeconds: 300,
	maxAgeSeconds: 3600,
	backgroundRefreshIntervalSeconds: 14400,
};

beforeAll(async () => {
	mock = await startMockOidc(
		{
			...defaultOptions({}),
			keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
			now: () => Math.floor(clock.now().epochMilliseconds / 1000),
		},
		{ port: 0, host: "127.0.0.1" },
	);
	mock.mock.options.issuer = mock.url;
	const config = configFor(database, { OIDC_ISSUER: mock.url });
	await migrateDatabase(config.db);
	dbConfig = config.db;
	a = connect(dbConnectionOptions(config.db), 3);
	b = connect(dbConnectionOptions(config.db), 3);
});

afterAll(async () => {
	await a?.close();
	await b?.close();
	await mock?.close();
});

beforeEach(() => {
	recorded.length = 0;
	log.info.mockClear();
	log.warn.mockClear();
	log.error.mockClear();
	mock.mock.outage = undefined;
	mock.mock.options.rotateRefreshTokens = false;
});

/** The groups service on pool `a` (or another), with the test's clock, cipher and events. */
function groupsWith(options: Partial<GroupsOptions> = {}) {
	const config = { ...CONFIG, ...options.config };
	return createGroups({
		db: a.db,
		client: { clientId: "tingbok-dev", clientSecret: "tingbok-dev-secret" },
		provider: createProvider({
			issuer: mock.url,
			clientId: "tingbok-dev",
			clock: clock.now,
		}),
		cipher,
		events,
		clock: clock.now,
		log,
		...options,
		config,
	});
}

let counter = 0;

/**
 * A user who has just signed in: the mock user, and in the database a user with the account
 * (encrypted tokens from the mock) and one session, as better-auth leaves them.
 */
async function provision(
	data: Partial<Omit<MockUser, "id">> = {},
	{ idToken = true, refreshToken = true } = {},
) {
	const id = `user-${++counter}`;
	const mockUser = mock.mock.upsertUser(id, {
		name: `User ${counter}`,
		email: `${id}@example.org`,
		groups: ["member"],
		...data,
	});
	const tokens = mock.mock.tokens(mockUser, SCOPE);
	const [row] = await a.db
		.insert(user)
		.values({ name: mockUser.name, email: mockUser.email, locale: "de" })
		.returning();
	await a.db.insert(account).values({
		userId: row!.id,
		providerId: "oidc",
		accountId: id,
		accessToken: `enc:${tokens.access_token as string}`,
		refreshToken: refreshToken ? `enc:${tokens.refresh_token as string}` : null,
		idToken: idToken ? (tokens.id_token as string) : null,
	});
	await a.db.insert(session).values({
		userId: row!.id,
		token: `token-${id}`,
		expiresAt: dateFromInstant(clock.now().add({ hours: 24 })),
	});
	return { id, userId: row!.id };
}

const groupNames = async (userId: string) =>
	[...(await groupsWith().read(userId)).groups].sort();

const sessionCount = async (userId: string) =>
	(await a.db.query.session.findMany({ where: { userId } })).length;

const later = (seconds: number) => clock.advance({ seconds });

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A token request that passes the answer through `change` (the parsed JSON). */
const rewriting =
	(change: (data: Record<string, unknown>) => void): typeof serverFetch =>
	async (url, init) => {
		const response = await serverFetch(url, init);
		const data = (await response.json()) as Record<string, unknown>;
		change(data);
		return Response.json(data, { status: response.status });
	};

describe("at sign-in", () => {
	it("writes the snapshot from the access token and emits user.created once", async () => {
		const { id, userId } = await provision({
			groups: ["/board/members", "Board", "member"],
			preferred_username: "ida",
		});
		const claim = await groupsWith().syncAtSignIn(userId);
		expect(claim).toEqual({
			kind: "groups",
			groups: ["/board/members", "Board", "member"],
		});
		expect(await groupNames(userId)).toEqual([
			"/board/members",
			"Board",
			"member",
		]);
		const stored = await a.db.query.user.findFirst({ where: { id: userId } });
		expect(stored?.username).toBe("ida");
		expect(recorded).toEqual([
			[
				"user.created",
				{
					userId,
					name: `User ${counter}`,
					email: `${id}@example.org`,
					locale: "de",
					username: "ida",
				},
			],
			[
				"group.changed",
				{
					userId,
					groups: ["/board/members", "Board", "member"],
					added: ["/board/members", "Board", "member"],
					removed: [],
				},
			],
		]);

		recorded.length = 0;
		await groupsWith().syncAtSignIn(userId);
		expect(recorded).toEqual([]);
		const sync = await a.db.query.userGroupSync.findFirst({
			where: { userId },
		});
		expect(sync?.refreshedAt?.equals(clock.now())).toBe(true);
	});

	it("replaces the memberships with the groups of the next sign-in", async () => {
		const { id, userId } = await provision({ groups: ["admin", "member"] });
		await groupsWith().syncAtSignIn(userId);
		recorded.length = 0;
		mock.mock.users.get(id)!.groups = ["member", "recorder"];
		await a.db
			.update(account)
			.set({
				accessToken: `enc:${mock.mock.tokens(mock.mock.users.get(id)!, SCOPE).access_token as string}`,
			})
			.where(eq(account.accountId, id));
		await groupsWith().syncAtSignIn(userId);
		expect(await groupNames(userId)).toEqual(["member", "recorder"]);
		expect(recorded).toEqual([
			[
				"group.changed",
				{
					userId,
					groups: ["member", "recorder"],
					added: ["recorder"],
					removed: ["admin"],
				},
			],
		]);
		// The group row stays, with when it was last seen.
		const admin = await a.db.query.group.findFirst({
			where: { name: "admin" },
		});
		expect(admin?.source).toBe("sso");
	});

	it("emits user.updated once with the changed profile fields, and nothing when unchanged", async () => {
		const { id, userId } = await provision({ preferred_username: "ida" });
		await groupsWith().syncAtSignIn(userId);
		recorded.length = 0;
		await groupsWith().syncAtSignIn(userId);
		expect(recorded).toEqual([]);

		const mockUser = mock.mock.users.get(id)!;
		mockUser.name = "Ida Renamed";
		mockUser.preferred_username = "ida2";
		const tokens = mock.mock.tokens(mockUser, SCOPE);
		await a.db
			.update(account)
			.set({
				accessToken: `enc:${tokens.access_token as string}`,
				idToken: tokens.id_token as string,
			})
			.where(eq(account.accountId, id));
		await groupsWith().syncAtSignIn(userId);
		expect(recorded).toEqual([
			["user.updated", { userId, changed: ["name", "username"] }],
		]);
		expect(
			await a.db.query.user.findFirst({
				where: { id: userId },
				columns: { name: true, username: true },
			}),
		).toEqual({ name: "Ida Renamed", username: "ida2" });

		// A provider that stops sending a username clears it.
		recorded.length = 0;
		mockUser.preferred_username = "";
		await a.db
			.update(account)
			.set({ idToken: mock.mock.tokens(mockUser, SCOPE).id_token as string })
			.where(eq(account.accountId, id));
		await groupsWith().syncAtSignIn(userId);
		expect(recorded).toEqual([
			["user.updated", { userId, changed: ["username"] }],
		]);
	});

	it("keeps an email address that another user already has", async () => {
		const first = await provision();
		const { id, userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		recorded.length = 0;
		const mockUser = mock.mock.users.get(id)!;
		mockUser.email = `${first.id}@example.org`;
		const changedEmail = mock.mock.tokens(mockUser, SCOPE);
		await a.db
			.update(account)
			.set({ idToken: changedEmail.id_token as string })
			.where(eq(account.accountId, id));
		await groupsWith().syncAtSignIn(userId);
		expect(recorded).toEqual([]);
		expect(log.warn).toHaveBeenCalledWith(
			{ userId },
			expect.stringContaining("another user already has"),
		);

		mockUser.email = `${id}-new@example.org`;
		const newEmail = mock.mock.tokens(mockUser, SCOPE);
		await a.db
			.update(account)
			.set({ idToken: newEmail.id_token as string })
			.where(eq(account.accountId, id));
		await groupsWith().syncAtSignIn(userId);
		expect(recorded).toEqual([
			["user.updated", { userId, changed: ["email"] }],
		]);
	});

	it("leaves the profile alone without a usable ID token", async () => {
		const { userId } = await provision({}, { idToken: false });
		await groupsWith().syncAtSignIn(userId);
		const before = await a.db.query.user.findFirst({ where: { id: userId } });
		expect(before?.username).toBeNull();
		await a.db
			.update(account)
			.set({ idToken: "not-a-jwt" })
			.where(eq(account.userId, userId));
		await groupsWith().syncAtSignIn(userId);
		expect(recorded.map(([name]) => name)).toEqual([
			"user.created",
			"group.changed",
		]);
	});

	it("gives no groups for a missing, malformed or overage claim, and logs why", async () => {
		const missing = await provision({ groups: undefined });
		expect(await groupsWith().syncAtSignIn(missing.userId)).toEqual({
			kind: "missing",
			reason: "absent",
		});
		expect(await groupNames(missing.userId)).toEqual([]);
		expect(log.warn).toHaveBeenCalledWith(
			expect.objectContaining({ reason: "absent", claim: "groups" }),
			'The provider sent no usable groups claim "groups" in the access_token: the user has no groups',
		);

		const malformed = await provision({ claims: { groups: [1, 2] } });
		expect(await groupsWith().syncAtSignIn(malformed.userId)).toMatchObject({
			reason: "malformed",
		});

		const overage = await provision({
			groups: undefined,
			claims: { _claim_names: { groups: "src1" } },
		});
		expect(await groupsWith().syncAtSignIn(overage.userId)).toMatchObject({
			reason: "overage",
		});
		expect(log.warn).toHaveBeenCalledWith(
			expect.objectContaining({ reason: "overage" }),
			expect.stringContaining("group overage"),
		);
		// Each still has a snapshot, so the next request does not refresh at once.
		expect(await groupsWith().read(overage.userId)).toMatchObject({
			refreshedAt: clock.now(),
		});
	});

	it("reads nested claims, the ID token and userinfo as configured", async () => {
		const nested = await provision({
			groups: undefined,
			claims: { realm_access: { roles: ["admin"] } },
		});
		await groupsWith({
			config: { ...CONFIG, claim: "realm_access.roles" },
		}).syncAtSignIn(nested.userId);
		expect(await groupNames(nested.userId)).toEqual(["admin"]);

		for (const source of ["id_token", "userinfo"] as const) {
			const { userId } = await provision({ groups: [source] });
			await groupsWith({ config: { ...CONFIG, source } }).syncAtSignIn(userId);
			expect(await groupNames(userId), source).toEqual([source]);
		}
	});

	it("gives no groups for a token that cannot be used, and logs a readable error", async () => {
		const { userId } = await provision();
		await a.db
			.update(account)
			.set({ accessToken: "enc:opaque-token" })
			.where(eq(account.userId, userId));
		expect(await groupsWith().syncAtSignIn(userId)).toMatchObject({
			kind: "missing",
		});
		expect(await groupNames(userId)).toEqual([]);
		expect(log.error).toHaveBeenCalledWith(
			expect.anything(),
			"The groups cannot be read: The provider's access token is not a JWT, so the groups cannot be read from it: set OIDC_GROUPS_SOURCE to id_token or userinfo",
		);
	});

	it("writes nothing without an access token", async () => {
		const { userId } = await provision();
		await a.db
			.update(account)
			.set({ accessToken: null })
			.where(eq(account.userId, userId));
		expect(await groupsWith().syncAtSignIn(userId)).toEqual({
			kind: "missing",
			reason: "absent",
		});
		expect(await groupsWith().read(userId)).toMatchObject({
			groups: new Set(),
			refreshedAt: null,
		});
		expect(log.error).toHaveBeenCalledWith(
			{ userId },
			"Signed in without an access token",
		);
	});
});

describe("refreshing", () => {
	it("serves a fresh snapshot without asking the provider", async () => {
		const { id, userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		later(299);
		expect(await groupsWith().current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});
		expect(mock.mock.refreshGrants.get(id)).toBeUndefined();
	});

	it("refreshes an old snapshot: new groups, new encrypted tokens, a removed admin loses the group", async () => {
		const { id, userId } = await provision({ groups: ["admin", "member"] });
		await groupsWith().syncAtSignIn(userId);
		recorded.length = 0;
		mock.mock.users.get(id)!.groups = ["member"];
		const before = await a.db.query.account.findFirst({ where: { userId } });
		later(300);
		const result = await groupsWith().current(userId);
		expect(result).toEqual({ kind: "groups", groups: new Set(["member"]) });
		expect(mock.mock.refreshGrants.get(id)).toBe(1);
		expect(recorded).toEqual([
			[
				"group.changed",
				{ userId, groups: ["member"], added: [], removed: ["admin"] },
			],
		]);
		const audited = await a.db.query.auditLog.findMany({
			where: { action: "core:user.groups-changed", targetId: userId },
			orderBy: { seq: "asc" },
		});
		expect(
			audited.map(({ at, actorKind, metadata }) => ({
				at,
				actorKind,
				metadata,
			})),
		).toEqual([
			{
				at: clock.now().subtract({ seconds: 300 }),
				actorKind: "system",
				metadata: { before: [], after: ["admin", "member"] },
			},
			{
				at: clock.now(),
				actorKind: "system",
				metadata: { before: ["admin", "member"], after: ["member"] },
			},
		]);
		const after = await a.db.query.account.findFirst({ where: { userId } });
		expect(after?.accessToken).toMatch(/^enc:/);
		expect(after?.accessToken).not.toBe(before?.accessToken);
		expect(after?.idToken).not.toBe(before?.idToken);
		expect(after?.accessTokenExpiresAt).not.toBeNull();
		expect(
			(await groupsWith().read(userId)).refreshedAt?.equals(clock.now()),
		).toBe(true);
	});

	it("refreshes a user without a snapshot at the first request", async () => {
		const { id, userId } = await provision({ groups: ["member"] });
		expect(await groupsWith().current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});
		expect(mock.mock.refreshGrants.get(id)).toBe(1);
		expect(recorded.map(([name]) => name)).toEqual([
			"user.created",
			"group.changed",
		]);
	});

	it("makes one provider call when two instances refresh one user at once", async () => {
		mock.mock.options.rotateRefreshTokens = true;
		const { id, userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		recorded.length = 0;
		mock.mock.users.get(id)!.groups = ["member", "board"];
		later(301);
		let calls = 0;
		const counting: typeof serverFetch = async (url, init) => {
			calls++;
			// Keeps the refresh in flight a little, so the others find its lease.
			await pause(50);
			return serverFetch(url, init);
		};
		const results = await Promise.all([
			groupsWith({ fetch: counting }).current(userId),
			groupsWith({ db: b.db, fetch: counting }).current(userId),
			groupsWith({ db: b.db, fetch: counting }).current(userId),
		]);
		expect(calls).toBe(1);
		expect(mock.mock.refreshGrants.get(id)).toBe(1);
		// The winner serves the new groups; the others the stored ones while it runs.
		expect(results).toContainEqual({
			kind: "groups",
			groups: new Set(["board", "member"]),
		});
		for (const result of results) expect(result.kind).toBe("groups");
		expect(await groupNames(userId)).toEqual(["board", "member"]);
		expect(recorded.filter(([name]) => name === "group.changed")).toHaveLength(
			1,
		);
	});

	it("serves the stored groups while another refresh holds the lease, even past the hard maximum", async () => {
		const { id, userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		later(3600);
		await a.db
			.update(userGroupSync)
			.set({ refreshingUntil: clock.now().add({ seconds: 15 }) })
			.where(eq(userGroupSync.userId, userId));
		expect(await groupsWith().current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});
		expect(mock.mock.refreshGrants.get(id)).toBeUndefined();

		// The instance that held it died: its lease ends on its own.
		later(15);
		mock.mock.users.get(id)!.groups = ["board"];
		expect(await groupsWith().current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["board"]),
		});
		expect(mock.mock.refreshGrants.get(id)).toBe(1);
		expect(await groupsWith().read(userId)).toMatchObject({
			refreshingUntil: null,
			retryAfter: null,
		});
	});

	it("does not exhaust a small connection pool when many users refresh at once", async () => {
		const small = connect(dbConnectionOptions(dbConfig), 2);
		try {
			const users = await Promise.all(
				Array.from({ length: 6 }, () => provision({ groups: ["member"] })),
			);
			for (const { userId } of users) await groupsWith().syncAtSignIn(userId);
			later(301);
			const slow: typeof serverFetch = async (url, init) => {
				await pause(30);
				return serverFetch(url, init);
			};
			const results = await Promise.all(
				users.map(({ userId }) =>
					groupsWith({ db: small.db, fetch: slow }).current(userId),
				),
			);
			for (const result of results) {
				expect(result).toEqual({ kind: "groups", groups: new Set(["member"]) });
			}
			for (const { id } of users) {
				expect(mock.mock.refreshGrants.get(id)).toBe(1);
			}
		} finally {
			await small.close();
		}
	});

	it("never reuses a rotated refresh token across consecutive refreshes", async () => {
		mock.mock.options.rotateRefreshTokens = true;
		const { id, userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		for (let i = 0; i < 3; i++) {
			later(301);
			expect(
				await groupsWith({ db: i % 2 ? a.db : b.db }).current(userId),
			).toMatchObject({ kind: "groups" });
		}
		expect(mock.mock.refreshGrants.get(id)).toBe(3);
		expect(await sessionCount(userId)).toBe(1);
	});

	it("keeps the sessions when a refresh outlives its lease and another one takes the lease over", async () => {
		mock.mock.options.rotateRefreshTokens = true;
		const { id, userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		later(301);
		// The first refresh rotates the refresh token at the provider, then stalls past its lease
		// (the timeout plus the margin) before it stores the rotated token. Meanwhile a second
		// request finds the lease expired and refreshes too.
		let second: unknown;
		const stalling: typeof serverFetch = async (url, init) => {
			const response = await serverFetch(url, init);
			later(16);
			second = await groupsWith({ db: b.db }).current(userId);
			return response;
		};
		await groupsWith({ fetch: stalling }).current(userId);
		expect(second).not.toEqual({ kind: "ended", reason: "rejected" });
		expect(await sessionCount(userId)).toBe(1);
		later(301);
		expect(await groupsWith().current(userId)).toMatchObject({
			kind: "groups",
		});
		expect(await sessionCount(userId)).toBe(1);
		expect(mock.mock.refreshGrants.get(id)).toBeGreaterThanOrEqual(1);
	});

	it("clears the redemption marker when the rotated tokens are stored", async () => {
		const { userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		later(301);
		expect(await groupsWith().current(userId)).toMatchObject({
			kind: "groups",
		});
		expect(
			await a.db.query.userGroupSync.findFirst({
				where: { userId },
			}),
		).toMatchObject({ refreshingUntil: null, redeemingSince: null });
	});

	it("does not refresh over a claim that was never released, and ends the sessions at the hard maximum", async () => {
		const { id, userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		// The holder of the claim died in the provider call: its lease ended, but it never released.
		later(301);
		await a.db
			.update(userGroupSync)
			.set({
				refreshingUntil: clock.now().subtract({ seconds: 1 }),
				redeemingSince: clock.now().subtract({ seconds: 2 }),
			})
			.where(eq(userGroupSync.userId, userId));
		mock.mock.users.get(id)!.groups = ["board"];
		expect(await groupsWith().current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});
		expect(mock.mock.refreshGrants.get(id)).toBeUndefined();
		later(3600);
		expect(await groupsWith().current(userId)).toEqual({
			kind: "ended",
			reason: "expired",
		});
		expect(await sessionCount(userId)).toBe(0);
	});

	it("ends every session at once when the provider rejects the refresh", async () => {
		const { id, userId } = await provision();
		await a.db.insert(session).values({
			userId,
			token: `second-${id}`,
			expiresAt: dateFromInstant(clock.now().add({ hours: 24 })),
		});
		await groupsWith().syncAtSignIn(userId);
		mock.mock.revoke(id);
		later(301);
		expect(await groupsWith().current(userId)).toEqual({
			kind: "ended",
			reason: "rejected",
		});
		expect(await sessionCount(userId)).toBe(0);
		expect(log.info).toHaveBeenCalledWith(
			{ userId, reason: "invalid_grant" },
			"The provider rejected the refresh: ending the user's sessions",
		);
	});

	it("ends the sessions without a stored refresh token or account", async () => {
		const noRefresh = await provision({}, { refreshToken: false });
		expect(await groupsWith().current(noRefresh.userId)).toEqual({
			kind: "ended",
			reason: "rejected",
		});
		expect(await sessionCount(noRefresh.userId)).toBe(0);

		const noAccount = await provision();
		await a.db.delete(account).where(eq(account.userId, noAccount.userId));
		expect(await groupsWith().current(noAccount.userId)).toEqual({
			kind: "ended",
			reason: "rejected",
		});
		expect(await sessionCount(noAccount.userId)).toBe(0);
	});

	it("keeps the last snapshot while the provider is down, until the hard maximum", async () => {
		const { userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		mock.mock.outage = 503;
		later(301);
		expect(await groupsWith().current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});
		expect(log.warn).toHaveBeenCalledWith(
			expect.objectContaining({ userId }),
			"The groups could not be refreshed: keeping the last ones until GROUPS_MAX_AGE_SECONDS",
		);
		later(3600 - 301 - 1);
		expect(await groupsWith().current(userId)).toMatchObject({
			kind: "groups",
		});
		later(1);
		expect(await groupsWith().current(userId)).toEqual({
			kind: "ended",
			reason: "expired",
		});
		expect(await sessionCount(userId)).toBe(0);
	});

	it("recovers when the provider is back before the hard maximum", async () => {
		const { id, userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		mock.mock.outage = 500;
		later(1000);
		await groupsWith().current(userId);
		mock.mock.outage = undefined;
		// Within the retry pause (the refresh interval, at most 60 seconds) nobody asks again.
		later(59);
		await groupsWith().current(userId);
		expect(mock.mock.refreshGrants.get(id)).toBeUndefined();
		later(1);
		await groupsWith().current(userId);
		expect(mock.mock.refreshGrants.get(id)).toBe(1);
		expect(await groupsWith().read(userId)).toMatchObject({
			refreshedAt: clock.now(),
			retryAfter: null,
		});
	});

	it("treats an unreachable provider, a hung token request and odd answers as an outage", async () => {
		const { userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		const reasons: unknown[] = [];
		async function attempt(options: Partial<GroupsOptions>) {
			later(60);
			expect(await groupsWith(options).current(userId)).toMatchObject({
				kind: "groups",
			});
			reasons.push(log.warn.mock.lastCall?.[0]?.reason);
		}
		later(241);
		await attempt({
			provider: createProvider({
				issuer: "http://127.0.0.1:9",
				clientId: "tingbok-dev",
			}),
		});

		// A token request that never answers is cancelled after the timeout.
		const hanging: Server = createServer(() => {});
		await new Promise<void>((resolve) =>
			hanging.listen(0, "127.0.0.1", resolve),
		);
		const { port } = hanging.address() as AddressInfo;
		try {
			await attempt({
				fetch: (url, init) =>
					serverFetch(`http://127.0.0.1:${port}/token`, init),
				refreshTimeoutMs: 50,
			});
		} finally {
			hanging.closeAllConnections();
			hanging.close();
		}
		await attempt({
			fetch: async () => Response.json({}, { status: 502 }),
		});
		await attempt({
			fetch: async () => new Response("not json", { status: 500 }),
		});
		await attempt({ fetch: async () => Response.json({ token_type: "x" }) });
		expect(reasons).toEqual([
			expect.stringContaining("could not be reached"),
			expect.stringContaining("timeout"),
			"the provider answered 502: undefined",
			"the provider answered 500: undefined",
			"the answer has no access token",
		]);
		expect(await sessionCount(userId)).toBe(1);
	});

	it("stores rotated tokens even when the groups cannot be read afterwards", async () => {
		mock.mock.options.rotateRefreshTokens = true;
		const { id, userId } = await provision({ groups: ["member"] });
		const userinfo = groupsWith({ config: { ...CONFIG, source: "userinfo" } });
		await userinfo.syncAtSignIn(userId);
		const before = await a.db.query.account.findFirst({ where: { userId } });
		later(301);
		// The token request succeeds, then userinfo is down.
		const failing = groupsWith({
			config: { ...CONFIG, source: "userinfo" },
			fetch: async (url, init) => {
				const response = await serverFetch(url, init);
				mock.mock.outage = 503;
				return response;
			},
		});
		expect(await failing.current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});
		const after = await a.db.query.account.findFirst({ where: { userId } });
		expect(after?.refreshToken).not.toBe(before?.refreshToken);
		mock.mock.outage = undefined;
		later(60);
		expect(await userinfo.current(userId)).toMatchObject({ kind: "groups" });
		expect(mock.mock.refreshGrants.get(id)).toBe(2);
		expect(await sessionCount(userId)).toBe(1);
	});

	it("keeps the tokens of the ID token source and drops groups without a new ID token", async () => {
		const { userId } = await provision({ groups: ["member"] });
		const byIdToken = groupsWith({ config: { ...CONFIG, source: "id_token" } });
		await byIdToken.syncAtSignIn(userId);
		later(301);
		const noIdToken = groupsWith({
			config: { ...CONFIG, source: "id_token" },
			fetch: rewriting((data) => {
				delete data.id_token;
				delete data.refresh_token;
				delete data.expires_in;
				data.refresh_token_expires_in = Temporal.Instant.from(
					"2027-01-01T00:00:00Z",
				)
					.since(clock.now())
					.total("seconds");
			}),
		});
		expect(await noIdToken.current(userId)).toEqual({
			kind: "groups",
			groups: new Set(),
		});
		expect(log.error).toHaveBeenCalledWith(
			expect.anything(),
			expect.stringContaining("The provider sent no ID token"),
		);
		const stored = await a.db.query.account.findFirst({ where: { userId } });
		expect(stored?.refreshTokenExpiresAt?.toISOString()).toBe(
			"2027-01-01T00:00:00.000Z",
		);
		expect(stored?.accessTokenExpiresAt).toBeNull();
	});

	it("leaves a snapshot written meanwhile (a sign-in) as it is", async () => {
		const { id, userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		later(301);
		mock.mock.users.get(id)!.groups = ["refreshed"];
		const racing = groupsWith({
			fetch: async (url, init) => {
				const response = await serverFetch(url, init);
				// A sign-in on another instance writes its snapshot first.
				await b.db
					.update(userGroupSync)
					.set({ refreshedAt: clock.now().add({ seconds: 1 }) })
					.where(eq(userGroupSync.userId, userId));
				return response;
			},
		});
		expect(await racing.current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});

		const fresh = await provision({ groups: ["member"] });
		const first = groupsWith({
			fetch: async (url, init) => {
				const response = await serverFetch(url, init);
				await b.db
					.update(userGroupSync)
					.set({ refreshedAt: clock.now() })
					.where(eq(userGroupSync.userId, fresh.userId));
				return response;
			},
		});
		expect(await first.current(fresh.userId)).toEqual({
			kind: "groups",
			groups: new Set(),
		});
	});

	it("follows the provider's profile at a refresh and emits user.updated once", async () => {
		const { id, userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		recorded.length = 0;
		mock.mock.users.get(id)!.name = "Renamed Person";
		later(301);
		await groupsWith().current(userId);
		expect(recorded).toEqual([["user.updated", { userId, changed: ["name"] }]]);
		const stored = await a.db.query.user.findFirst({ where: { id: userId } });
		expect(stored?.name).toBe("Renamed Person");
		recorded.length = 0;
		later(301);
		await groupsWith().current(userId);
		expect(recorded).toEqual([]);
	});

	it("stores the new tokens, gives up the lease and reports an unexpected error", async () => {
		const { userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		const before = await a.db.query.account.findFirst({ where: { userId } });
		later(301);
		const real = createProvider({
			issuer: mock.url,
			clientId: "tingbok-dev",
			clock: clock.now,
		});
		const broken = groupsWith({
			provider: {
				...real,
				verify: () => Promise.reject(new Error("a bug")),
			},
		});
		await expect(broken.current(userId)).rejects.toThrow("a bug");
		const after = await a.db.query.account.findFirst({ where: { userId } });
		expect(after?.accessToken).not.toBe(before?.accessToken);
		expect(await groupsWith().read(userId)).toMatchObject({
			refreshingUntil: null,
			retryAfter: null,
		});
	});

	it("ends the sessions at once when the first attempt after the hard maximum fails", async () => {
		const { userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		mock.mock.outage = 503;
		later(3600);
		expect(await groupsWith().current(userId)).toEqual({
			kind: "ended",
			reason: "expired",
		});
		expect(await sessionCount(userId)).toBe(0);
	});

	it("counts a sign-in after a claim that never synced as the first snapshot", async () => {
		const { userId } = await provision({ groups: ["member"] });
		await a.db
			.insert(userGroupSync)
			.values({ userId, refreshedAt: null, refreshingUntil: clock.now() });
		await groupsWith().syncAtSignIn(userId);
		expect(recorded.map(([name]) => name)).toEqual([
			"user.created",
			"group.changed",
		]);
	});

	it("gives up the lease when the account is gone", async () => {
		const { userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		await a.db.delete(account).where(eq(account.userId, userId));
		later(301);
		expect(await groupsWith().current(userId)).toEqual({
			kind: "ended",
			reason: "rejected",
		});
		expect((await groupsWith().read(userId)).refreshingUntil).toBeNull();
	});
});

describe("the background refresh", () => {
	it("refreshes a due snapshot of a user with a live session, without any request", async () => {
		const { id, userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		mock.mock.users.get(id)!.groups = ["member", "auditor"];
		later(300);
		await groupsWith().backgroundRefresh(userId);
		expect(mock.mock.refreshGrants.get(id)).toBe(1);
		expect(await groupNames(userId)).toEqual(["auditor", "member"]);
	});

	it("does not ask the provider for a snapshot younger than the refresh interval", async () => {
		const { id, userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		later(299);
		await groupsWith().backgroundRefresh(userId);
		expect(mock.mock.refreshGrants.get(id)).toBeUndefined();
	});

	it("skips a user whose sessions have all ended, and does not ask the provider", async () => {
		const { id, userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		await a.db
			.update(session)
			.set({ expiresAt: dateFromInstant(clock.now().subtract({ seconds: 1 })) })
			.where(eq(session.userId, userId));
		later(301);
		await groupsWith().backgroundRefresh(userId);
		expect(mock.mock.refreshGrants.get(id)).toBeUndefined();
	});

	it("ends the sessions of a revoked idle user at its background run", async () => {
		const { id, userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		mock.mock.revoke(id);
		later(301);
		await groupsWith().backgroundRefresh(userId);
		expect(await sessionCount(userId)).toBe(0);
	});

	it("keeps an idle user's sessions through a provider outage shorter than the maximum age", async () => {
		const { userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		mock.mock.outage = 503;
		later(301);
		await groupsWith().backgroundRefresh(userId);
		expect(await sessionCount(userId)).toBe(1);
		mock.mock.outage = undefined;
		later(301);
		await groupsWith().backgroundRefresh(userId);
		expect(await sessionCount(userId)).toBe(1);
	});
});

describe("the snapshot", () => {
	it("is empty for an unknown user", async () => {
		expect(
			await groupsWith().read("00000000-0000-7000-8000-000000000000"),
		).toEqual({
			groups: new Set(),
			refreshedAt: null,
			refreshingUntil: null,
			retryAfter: null,
		});
	});

	it("records when each group was first and last seen", async () => {
		const { userId } = await provision({ groups: ["seen-twice"] });
		await groupsWith().syncAtSignIn(userId);
		const first = clock.now();
		later(10);
		const other = await provision({ groups: ["seen-twice"] });
		await groupsWith().syncAtSignIn(other.userId);
		const [row] = await a.db
			.select()
			.from(group)
			.where(eq(group.name, "seen-twice"));
		expect(row!.firstSeenAt.equals(first)).toBe(true);
		expect(row!.lastSeenAt.equals(clock.now())).toBe(true);
	});
});
