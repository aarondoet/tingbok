import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sealSecret } from "#lib/plugin-runtime/settings-secrets.ts";
import { dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect, type Connection } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { account, session, user } from "../db/schema/index.ts";
import { serverFetch } from "../http/fetch.ts";
import { type ConfirmDeps, createConfirmation } from "./confirm.ts";
import { createProvider } from "./provider.ts";

const database = await useTestDatabase();
const REDIRECT_URI = "http://localhost:4173/api/auth/callback/oidc";
const KEY = new Uint8Array(32).fill(7);
const CLIENT = { clientId: "tingbok-dev", clientSecret: "tingbok-dev-secret" };
let mock: RunningMockOidc;
let connection: Connection;
let clock: FakeClock;
let who: { userId: string; email: string; sessionId: string };

beforeAll(async () => {
	mock = await startMockOidc(
		{
			...defaultOptions({}),
			keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
		},
		{ port: 0, host: "127.0.0.1" },
	);
	mock.mock.options.issuer = mock.url;
	const config = configFor(database);
	await migrateDatabase(config.db);
	connection = connect(dbConnectionOptions(config.db), 2);
});

afterAll(async () => {
	await connection?.close();
	await mock?.close();
});

/** Somebody who is signed in, and whom the provider knows as `sub`. */
async function signedIn(sub: string) {
	const { db } = connection;
	const email = `${sub}@example.org`;
	const [person] = await db
		.insert(user)
		.values({ name: sub, email, locale: "en" })
		.returning();
	await db.insert(account).values({
		userId: person!.id,
		providerId: "oidc",
		accountId: sub,
	});
	const [found] = await db
		.insert(session)
		.values({
			userId: person!.id,
			token: `token-${sub}`,
			expiresAt: dateFromInstant(clock.now().add({ hours: 24 })),
		})
		.returning();
	mock.mock.upsertUser(sub, { name: sub, email });
	return { userId: person!.id, email, sessionId: found!.id };
}

let count = 0;
let sub: string;
beforeEach(async () => {
	// The provider signs with the real time.
	clock = new FakeClock(Temporal.Now.instant());
	sub = `signer-${++count}`;
	who = await signedIn(sub);
});

const confirmationWith = (change: Partial<ConfirmDeps> = {}) =>
	createConfirmation({
		db: connection.db,
		provider: createProvider({
			issuer: mock.url,
			clientId: CLIENT.clientId,
		}),
		client: CLIENT,
		redirectUri: REDIRECT_URI,
		key: KEY,
		clock: clock.now,
		...change,
	});

/** What the provider says about when the user signed in. */
const signedInAgo = (seconds: number | null) =>
	mock.mock.upsertUser(sub, {
		name: sub,
		email: who.email,
		signedInAgo: seconds,
	});

/** Signs in as `as` at the provider; what it sends the browser back with. */
async function answerOf(url: string, as = sub): Promise<URLSearchParams> {
	const authorize = new URL(url);
	authorize.searchParams.set("mock_user", as);
	const response = await serverFetch(authorize);
	expect(response.status).toBe(302);
	const back = new URL(response.headers.get("location")!);
	expect(`${back.origin}${back.pathname}`).toBe(REDIRECT_URI);
	return back.searchParams;
}

/** A whole attempt, at the provider as `as`. */
async function attempt(
	confirmation = confirmationWith(),
	as = sub,
	by: typeof who | undefined = who,
) {
	const { url, cookie } = await confirmation.start(who, "/p/board/1?x=1#sign");
	return confirmation.finish(await answerOf(url, as), cookie, by);
}

const TO = "/p/board/1?x=1#sign";

describe("starting to confirm a step", () => {
	it("asks the provider for a new sign-in of the same user, with a secret of its own each time", async () => {
		const { url, cookie } = await confirmationWith().start(who, "/x");
		const { origin, pathname, searchParams } = new URL(url);
		expect(`${origin}${pathname}`).toBe(`${mock.url}/authorize`);
		expect(Object.fromEntries(searchParams)).toMatchObject({
			client_id: CLIENT.clientId,
			redirect_uri: REDIRECT_URI,
			response_type: "code",
			scope: "openid",
			prompt: "login",
			max_age: "0",
			login_hint: who.email,
			code_challenge_method: "S256",
		});
		expect(cookie).not.toContain(searchParams.get("state")!);
		const again = new URL((await confirmationWith().start(who, "/x")).url);
		for (const name of ["state", "nonce", "code_challenge"]) {
			expect(searchParams.get(name)!.length).toBeGreaterThan(20);
			expect(again.searchParams.get(name)).not.toBe(searchParams.get(name));
		}
	});

	it("tells the answer to an attempt from an ordinary sign-in", async () => {
		const confirmation = confirmationWith();
		const { url, cookie } = await confirmation.start(who, "/x");
		const state = new URL(url).searchParams.get("state")!;
		const params = (value: string) => new URLSearchParams({ state: value });
		expect(confirmation.isAnswerTo(params(state), cookie)).toBe(true);
		expect(confirmation.isAnswerTo(params(`${state}x`), cookie)).toBe(false);
		expect(
			confirmation.isAnswerTo(params(state.replace(/^./, "~")), cookie),
		).toBe(false);
		expect(confirmation.isAnswerTo(new URLSearchParams(), cookie)).toBe(false);
		expect(confirmation.isAnswerTo(params(state), undefined)).toBe(false);
		expect(confirmation.isAnswerTo(params(state), "forged")).toBe(false);
		const sealed = (text: string) => sealSecret(KEY, text, "auth-confirm");
		expect(confirmation.isAnswerTo(params(state), sealed("{}"))).toBe(false);
		// Another instance with the same key finishes it, one with another key does not.
		expect(confirmationWith().isAnswerTo(params(state), cookie)).toBe(true);
		expect(
			confirmationWith({ key: new Uint8Array(32).fill(8) }).isAnswerTo(
				params(state),
				cookie,
			),
		).toBe(false);
	});
});

describe("finishing it", () => {
	it("counts for five minutes, in this session only", async () => {
		const confirmation = confirmationWith();
		expect(await confirmation.confirmedUntil(who)).toBeUndefined();
		expect(await attempt()).toEqual({ to: TO });

		const until = (await confirmation.confirmedUntil(who))!;
		expect(Math.round(until.since(clock.now()).total("seconds"))).toBe(300);
		const other = await signedIn(`${sub}-other`);
		expect(await confirmation.confirmedUntil(other)).toBeUndefined();
		expect(
			await confirmation.confirmedUntil({
				userId: other.userId,
				sessionId: who.sessionId,
			}),
		).toBeUndefined();

		clock.advance({ minutes: 4, seconds: 59 });
		expect(await confirmation.confirmedUntil(who)).toBeDefined();
		clock.advance({ seconds: 1 });
		expect(await confirmation.confirmedUntil(who)).toBeUndefined();
	});

	it("needs the provider's word that the user signed in just now", async () => {
		signedInAgo(null);
		expect(await attempt()).toEqual({
			to: TO,
			problem: "time-missing",
			detail: expect.stringContaining("auth_time") as string,
		});
		signedInAgo(3600);
		expect(await attempt()).toMatchObject({ to: TO, problem: "not-fresh" });
		expect(await confirmationWith().confirmedUntil(who)).toBeUndefined();

		// The provider's clock may be a little behind.
		signedInAgo(30);
		expect(await attempt()).toEqual({ to: TO });
	});

	it("refuses another user of the provider", async () => {
		await signedIn(`${sub}-other`);
		expect(await attempt(undefined, `${sub}-other`)).toMatchObject({
			problem: "other-user",
		});
		expect(await confirmationWith().confirmedUntil(who)).toBeUndefined();
	});

	it("refuses another session, nobody, and an attempt that took too long", async () => {
		const other = await signedIn(`${sub}-other`);
		expect(await attempt(undefined, sub, other)).toMatchObject({
			problem: "ended",
		});
		const confirmation = confirmationWith();
		const { url, cookie } = await confirmation.start(who, "/x");
		const answer = await answerOf(url);
		expect(await confirmation.finish(answer, cookie, undefined)).toMatchObject({
			to: "/x",
			problem: "ended",
		});
		clock.advance({ minutes: 10, seconds: 1 });
		expect(await confirmation.finish(answer, cookie, who)).toMatchObject({
			problem: "ended",
		});
	});

	it("fails when the provider refuses, or the user has no account there", async () => {
		const confirmation = confirmationWith();
		const { cookie } = await confirmation.start(who, "/x");
		expect(
			await confirmation.finish(
				new URLSearchParams({ error: "access_denied" }),
				cookie,
				who,
			),
		).toEqual({
			to: "/x",
			problem: "failed",
			detail: "The provider refused: access_denied",
		});
		await connection.db.delete(account);
		expect(await attempt()).toMatchObject({
			problem: "failed",
			detail: "The user has no account",
		});
	});

	it("redeems a code once, and only for the attempt it belongs to", async () => {
		const confirmation = confirmationWith();
		const one = await confirmation.start(who, "/x");
		const answer = await answerOf(one.url);
		expect(await confirmation.finish(answer, one.cookie, who)).toEqual({
			to: "/x",
		});
		expect(await confirmation.finish(answer, one.cookie, who)).toMatchObject({
			problem: "failed",
			detail: expect.stringMatching(/^The provider answered 4/) as string,
		});
	});

	it.each([
		["another nonce", { nonce: "of-another-attempt" }],
		["no nonce", {}],
	])("refuses an ID token with %s", async (_name, claims) => {
		const confirmation = confirmationWith({
			provider: {
				authorizationEndpoint: async () => `${mock.url}/authorize`,
				tokenEndpoint: async () => `${mock.url}/token`,
				verify: async () => ({ sub, auth_time: 9e9, ...claims }),
			},
		});
		expect(await attempt(confirmation)).toMatchObject({
			problem: "failed",
			detail: "The ID token is of another attempt",
		});
	});

	it("fails without an ID token in the provider's answer", async () => {
		const asked = vi.fn<typeof serverFetch>(async () =>
			Response.json({ access_token: "only" }),
		);
		expect(await attempt(confirmationWith({ fetch: asked }))).toMatchObject({
			problem: "failed",
			detail: "The provider's answer has no ID token",
		});
		expect(asked).toHaveBeenCalledOnce();
	});

	it("uses the real clock and fetch by default", async () => {
		const confirmation = createConfirmation({
			db: connection.db,
			provider: createProvider({
				issuer: mock.url,
				clientId: CLIENT.clientId,
			}),
			client: CLIENT,
			redirectUri: REDIRECT_URI,
			key: KEY,
		});
		expect(await attempt(confirmation)).toEqual({ to: TO });
		expect(await confirmation.confirmedUntil(who)).toBeDefined();
	});
});
