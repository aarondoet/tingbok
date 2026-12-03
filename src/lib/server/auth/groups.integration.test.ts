import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { refreshAccessToken } from "better-auth/oauth2";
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
		expect(sync?.refreshedAt.equals(clock.now())).toBe(true);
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
		expect(await groupsWith().read(userId)).toEqual({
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
		const counting: typeof refreshAccessToken = async (options) => {
			calls++;
			// Holds the lock a little, so the other instance must wait for it.
			await new Promise((resolve) => setTimeout(resolve, 50));
			return refreshAccessToken(options);
		};
		const results = await Promise.all([
			groupsWith({ refresh: counting }).current(userId),
			groupsWith({ db: b.db, refresh: counting }).current(userId),
			groupsWith({ db: b.db, refresh: counting }).current(userId),
		]);
		expect(calls).toBe(1);
		expect(mock.mock.refreshGrants.get(id)).toBe(1);
		for (const result of results) {
			expect(result).toEqual({
				kind: "groups",
				groups: new Set(["board", "member"]),
			});
		}
		expect(recorded.filter(([name]) => name === "group.changed")).toHaveLength(
			1,
		);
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
		const { userId } = await provision({ groups: ["member"] });
		await groupsWith().syncAtSignIn(userId);
		mock.mock.outage = 500;
		later(1000);
		await groupsWith().current(userId);
		mock.mock.outage = undefined;
		later(1);
		await groupsWith().current(userId);
		expect(
			(await groupsWith().read(userId)).refreshedAt?.equals(clock.now()),
		).toBe(true);
	});

	it("treats an unreachable provider and a hung token request as an outage", async () => {
		const { userId } = await provision();
		await groupsWith().syncAtSignIn(userId);
		later(301);
		const unreachable = groupsWith({
			provider: createProvider({
				issuer: "http://127.0.0.1:9",
				clientId: "tingbok-dev",
			}),
		});
		expect(await unreachable.current(userId)).toMatchObject({
			kind: "groups",
		});
		expect(log.warn).toHaveBeenLastCalledWith(
			expect.objectContaining({
				reason: expect.stringContaining("could not be reached"),
			}),
			expect.any(String),
		);

		const hung = groupsWith({
			refresh: () => new Promise(() => {}),
			refreshTimeoutMs: 20,
		});
		expect(await hung.current(userId)).toMatchObject({ kind: "groups" });
		expect(log.warn).toHaveBeenLastCalledWith(
			expect.objectContaining({ reason: "the token request timed out" }),
			expect.any(String),
		);

		const odd = groupsWith({
			refresh: () => Promise.reject({ status: 502 }),
		});
		await odd.current(userId);
		expect(log.warn).toHaveBeenLastCalledWith(
			expect.objectContaining({
				reason: "the provider answered 502: undefined",
			}),
			expect.any(String),
		);
		const bare = groupsWith({ refresh: () => Promise.reject(null) });
		await bare.current(userId);
		expect(log.warn).toHaveBeenLastCalledWith(
			expect.objectContaining({
				reason: "the provider answered with an error: undefined",
			}),
			expect.any(String),
		);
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
			refresh: async (options) => {
				const tokens = await refreshAccessToken(options);
				mock.mock.outage = 503;
				return tokens;
			},
		});
		expect(await failing.current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});
		const after = await a.db.query.account.findFirst({ where: { userId } });
		expect(after?.refreshToken).not.toBe(before?.refreshToken);
		mock.mock.outage = undefined;
		later(1);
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
			refresh: async (options) => ({
				...(await refreshAccessToken(options)),
				idToken: undefined,
				refreshToken: undefined,
				accessTokenExpiresAt: undefined,
				refreshTokenExpiresAt: dateFromInstant(
					Temporal.Instant.from("2027-01-01T00:00:00Z"),
				),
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
			refresh: async (options) => {
				const tokens = await refreshAccessToken(options);
				// A sign-in on another instance writes its snapshot first.
				await b.db
					.update(userGroupSync)
					.set({ refreshedAt: clock.now().add({ seconds: 1 }) })
					.where(eq(userGroupSync.userId, userId));
				return tokens;
			},
		});
		expect(await racing.current(userId)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});

		const fresh = await provision({ groups: ["member"] });
		const first = groupsWith({
			refresh: async (options) => {
				const tokens = await refreshAccessToken(options);
				await b.db
					.insert(userGroupSync)
					.values({ userId: fresh.userId, refreshedAt: clock.now() });
				return tokens;
			},
		});
		expect(await first.current(fresh.userId)).toEqual({
			kind: "groups",
			groups: new Set(),
		});
	});
});

describe("the snapshot", () => {
	it("is empty for an unknown user", async () => {
		expect(
			await groupsWith().read("00000000-0000-7000-8000-000000000000"),
		).toEqual({ groups: new Set(), refreshedAt: null });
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
