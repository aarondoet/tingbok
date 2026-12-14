import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
	GenericContainer,
	type StartedTestContainer,
	Wait,
} from "testcontainers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeClock } from "../helpers/clock.ts";
import { configFor } from "../helpers/db.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { dbConnectionOptions, type GroupsConfig } from "#lib/server/config.ts";
import { connect, type Connection } from "#lib/server/db/client.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { account, session, user } from "#lib/server/db/schema/index.ts";
import { serverFetch } from "#lib/server/http/fetch.ts";
import type { GroupsSource } from "#lib/server/config.ts";
import { createGroups, type TokenCipher } from "#lib/server/auth/groups.ts";
import type { UserEvents } from "#lib/server/auth/events.ts";
import { sweep } from "#lib/server/auth/background-refresh.ts";
import { createProvider } from "#lib/server/auth/provider.ts";
import { dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";

/*
 * The groups snapshot against a real Keycloak (`npm run test:idp-keycloak`, nightly in CI): the
 * group-membership mapper documented in the README, signature checks against Keycloak's keys,
 * refresh-token rotation and revocation. The realm (keycloak-realm.json) rotates refresh tokens
 * and rejects any reuse, so a second use of one refresh token would end the session.
 */

const KEYCLOAK_IMAGE = "quay.io/keycloak/keycloak:26.8.2";
const ADMIN = { username: "admin", password: "admin-password" };
const CLIENT = { clientId: "tingbok", clientSecret: "tingbok-keycloak-secret" };

const database = await useTestDatabase();
let keycloak: StartedTestContainer;
let base: string;
let issuer: string;
let a: Connection;
let b: Connection;

// Keycloak signs with the real time, so the fake clock starts now and only moves forward a little.
const clock = new FakeClock(Temporal.Now.instant());

const cipher: TokenCipher = {
	encrypt: async (token) => token,
	decrypt: async (token) => token,
};

beforeAll(async () => {
	keycloak = await new GenericContainer(KEYCLOAK_IMAGE)
		.withEnvironment({
			KC_BOOTSTRAP_ADMIN_USERNAME: ADMIN.username,
			KC_BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password,
			KC_HEALTH_ENABLED: "true",
		})
		.withCopyContentToContainer([
			{
				content: readFileSync(new URL("keycloak-realm.json", import.meta.url)),
				target: "/opt/keycloak/data/import/tingbok.json",
			},
		])
		.withCommand(["start-dev", "--import-realm"])
		.withExposedPorts(8080, 9000)
		.withWaitStrategy(Wait.forHttp("/health/ready", 9000))
		.withStartupTimeout(180_000)
		.start();
	base = `http://${keycloak.getHost()}:${keycloak.getMappedPort(8080)}`;
	issuer = `${base}/realms/tingbok`;
	const config = configFor(database, { OIDC_ISSUER: issuer });
	await migrateDatabase(config.db);
	a = connect(dbConnectionOptions(config.db), 3);
	b = connect(dbConnectionOptions(config.db), 3);
}, 240_000);

afterAll(async () => {
	await a?.close();
	await b?.close();
	await keycloak?.stop();
});

/** A form post to Keycloak; the parsed JSON answer, or an error with the body. */
async function post(path: string, form: Record<string, string>) {
	const response = await serverFetch(`${base}${path}`, {
		method: "POST",
		body: new URLSearchParams(form),
	});
	const body = (await response.json()) as Record<string, unknown>;
	if (!response.ok) throw new Error(`${path}: ${JSON.stringify(body)}`);
	return body;
}

/** A call to the admin API with a token of the bootstrap admin. */
async function admin(method: string, path: string, body?: unknown) {
	const { access_token } = await post(
		"/realms/master/protocol/openid-connect/token",
		{ grant_type: "password", client_id: "admin-cli", ...ADMIN },
	);
	const response = await serverFetch(`${base}/admin/realms/tingbok${path}`, {
		method,
		headers: {
			authorization: `Bearer ${access_token as string}`,
			"content-type": "application/json",
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	if (!response.ok) {
		throw new Error(
			`${method} ${path}: ${response.status} ${await response.text()}`,
		);
	}
	return response;
}

async function groupId(name: string) {
	const groups = (await (
		await admin("GET", `/groups?exact=true&search=${name}`)
	).json()) as { id: string; name: string }[];
	return groups.find((group) => group.name === name)!.id;
}

const join = async (keycloakId: string, name: string) =>
	void (await admin(
		"PUT",
		`/users/${keycloakId}/groups/${await groupId(name)}`,
	));
const leave = async (keycloakId: string, name: string) =>
	void (await admin(
		"DELETE",
		`/users/${keycloakId}/groups/${await groupId(name)}`,
	));

/**
 * A Keycloak user in `groups` who has just signed in: the tokens come from the password grant (the
 * app uses the code flow; the tokens are the same), stored as better-auth stores them.
 */
async function signedIn(groups: string[]) {
	const username = `user-${randomUUID()}`;
	const password = randomUUID();
	await admin("POST", "/users", {
		username,
		enabled: true,
		email: `${username}@example.org`,
		emailVerified: true,
		firstName: "Kim",
		lastName: "Keycloak",
		groups: groups.map((name) => `/${name}`),
		credentials: [{ type: "password", value: password, temporary: false }],
	});
	const tokens = await post("/realms/tingbok/protocol/openid-connect/token", {
		grant_type: "password",
		client_id: CLIENT.clientId,
		client_secret: CLIENT.clientSecret,
		scope: "openid profile email",
		username,
		password,
	});
	const claims = JSON.parse(
		Buffer.from(
			(tokens.id_token as string).split(".")[1]!,
			"base64url",
		).toString(),
	) as { sub: string };
	const [row] = await a.db
		.insert(user)
		.values({
			name: "Kim Keycloak",
			email: `${username}@example.org`,
			locale: "en",
		})
		.returning();
	await a.db.insert(account).values({
		userId: row!.id,
		providerId: "oidc",
		accountId: claims.sub,
		accessToken: tokens.access_token as string,
		refreshToken: tokens.refresh_token as string,
		idToken: tokens.id_token as string,
	});
	await a.db.insert(session).values({
		userId: row!.id,
		token: `token-${username}`,
		expiresAt: dateFromInstant(clock.now().add({ hours: 24 })),
	});
	return { keycloakId: claims.sub, userId: row!.id };
}

const CONFIG: GroupsConfig = {
	claim: "groups",
	source: "access_token",
	adminGroup: "admin",
	refreshIntervalSeconds: 1,
	maxAgeSeconds: 3600,
	backgroundRefreshIntervalSeconds: 14400,
};

/**
 * The user events go to the outbox in production, and the outbox needs the instance's job queue,
 * which this test does not start. The events are not asserted here, so they are dropped.
 */
const NO_EVENTS: UserEvents = {
	userCreated: () => undefined,
	userUpdated: () => undefined,
	userDeleted: () => undefined,
	groupChanged: () => undefined,
};

/** The groups service on `connection`; `calls` counts the token requests to Keycloak. */
function groupsOn(
	connection: Connection,
	source: GroupsSource = "access_token",
	calls = { count: 0 },
) {
	return createGroups({
		db: connection.db,
		events: NO_EVENTS,
		config: { ...CONFIG, source },
		client: CLIENT,
		provider: createProvider({
			issuer,
			clientId: CLIENT.clientId,
			clock: clock.now,
		}),
		cipher,
		clock: clock.now,
		fetch: (url, init) => {
			calls.count++;
			return serverFetch(url, init);
		},
	});
}

const names = (
	current: Awaited<ReturnType<ReturnType<typeof groupsOn>["current"]>>,
) => (current.kind === "groups" ? [...current.groups].sort() : current);

describe("the groups from Keycloak", () => {
	it.each(["access_token", "id_token", "userinfo"] as const)(
		"reads the group mapper's claim from the %s at sign-in",
		async (source) => {
			const { userId } = await signedIn(["member", "admin"]);
			const claim = await groupsOn(a, source).syncAtSignIn(userId);
			expect(claim.kind === "groups" && [...claim.groups].sort()).toEqual([
				"admin",
				"member",
			]);
		},
	);

	it("applies a membership change, such as a removed admin, at the next refresh", async () => {
		const { keycloakId, userId } = await signedIn(["member", "admin"]);
		const groups = groupsOn(a);
		await groups.syncAtSignIn(userId);
		await leave(keycloakId, "admin");
		clock.advance({ seconds: 2 });
		expect(names(await groups.current(userId))).toEqual(["member"]);
	});

	it("uses a rotating refresh token once when two instances refresh at the same time", async () => {
		const { keycloakId, userId } = await signedIn(["member"]);
		const calls = { count: 0 };
		await groupsOn(a, "access_token", calls).syncAtSignIn(userId);
		await join(keycloakId, "admin");
		clock.advance({ seconds: 2 });
		const results = await Promise.all(
			[a, b, a, b].map((connection) =>
				groupsOn(connection, "access_token", calls).current(userId),
			),
		);
		expect(calls.count).toBe(1);
		// The winner serves the new groups; the others the stored ones while it runs.
		expect(results.map(names)).toContainEqual(["admin", "member"]);
		expect(names(await groupsOn(b).current(userId))).toEqual([
			"admin",
			"member",
		]);

		// The rotated refresh token was stored, so the next refresh works (on the other pool).
		await leave(keycloakId, "admin");
		clock.advance({ seconds: 2 });
		expect(
			names(await groupsOn(b, "access_token", calls).current(userId)),
		).toEqual(["member"]);
		expect(calls.count).toBe(2);
	});

	it("ends the sessions when Keycloak has logged the user out", async () => {
		const { keycloakId, userId } = await signedIn(["member"]);
		const groups = groupsOn(a);
		await groups.syncAtSignIn(userId);
		await admin("POST", `/users/${keycloakId}/logout`);
		clock.advance({ seconds: 2 });
		expect(await groups.current(userId)).toEqual({
			kind: "ended",
			reason: "rejected",
		});
		expect(await a.db.query.session.findMany({ where: { userId } })).toEqual(
			[],
		);
	});

	it("refreshes an idle user's groups in a background run, as the sweep and its job do", async () => {
		const { keycloakId, userId } = await signedIn(["member"]);
		const groups = groupsOn(a);
		await groups.syncAtSignIn(userId);
		await join(keycloakId, "admin");
		// The sweep's first tick starts the clock; the run comes one interval later, with no request.
		// The interval is short: the tokens are verified against this fake clock, which must stay
		// near the real time Keycloak issues them at.
		const interval = Temporal.Duration.from({ seconds: 2 });
		const queued: string[] = [];
		const enqueue = async (_name: string, data: object) => {
			queued.push((data as { userId: string }).userId);
			return "job";
		};
		const sweepNow = () =>
			sweep({ db: a.db, interval, enqueue, clock: clock.now });
		expect(await sweepNow()).toEqual({ started: false });
		clock.advance({ seconds: 2 });
		expect(await sweepNow()).toMatchObject({ started: true });
		expect(queued).toContain(userId);

		await groups.backgroundRefresh(userId);
		expect([...(await groups.read(userId)).groups].sort()).toEqual([
			"admin",
			"member",
		]);
	});
});
