import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decryptOAuthToken } from "better-auth/oauth2";
import { eq } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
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
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { configFor } from "../helpers/db.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { connect, type Connection } from "../../src/lib/server/db/client.ts";
import { dbConnectionOptions } from "../../src/lib/server/config.ts";
import { migrateDatabase } from "../../src/lib/server/db/migrate.ts";
import {
	account,
	rateLimit,
	session,
	user,
	userGroupSync,
} from "../../src/lib/server/db/schema/index.ts";
import { dateFromInstant } from "../../src/lib/time/interop.ts";
import { Temporal } from "../../src/lib/time/temporal.ts";
import { LOCALE_COOKIE } from "../../src/lib/server/i18n.ts";
import {
	type Auth,
	CREDENTIAL_PATHS,
	createAuth,
} from "../../src/lib/server/auth/auth.ts";
import { LOGIN_REFUSED_COOKIE } from "../../src/lib/server/auth/redirect.ts";
import type {
	LoginGate,
	UserEvents,
} from "../../src/lib/server/auth/events.ts";

const database = await useTestDatabase();
const PUBLIC_URL = "http://localhost:4173";
let mock: RunningMockOidc;
let connection: Connection;
let auth: Auth;
const onLogin = vi.fn();
const refuseLogin = vi.fn<LoginGate>(async () => undefined);
const quietUserEvents: UserEvents = {
	userCreated: async () => {},
	userUpdated: async () => {},
	userDeleted: async () => {},
	groupChanged: async () => {},
};

beforeAll(async () => {
	mock = await startMockOidc(
		{
			...defaultOptions({}),
			keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
		},
		{ port: 0, host: "127.0.0.1" },
	);
	mock.mock.options.issuer = mock.url;
	const config = configFor(database, {
		PUBLIC_URL,
		OIDC_ISSUER: mock.url,
	});
	await migrateDatabase(config.db);
	connection = connect(dbConnectionOptions(config.db), 2);
	auth = createAuth({
		config,
		db: connection.db,
		onLogin,
		refuseLogin,
		locales: ["de", "en"],
		log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
		// The outbox needs the job queue, which these tests do not start.
		groups: { events: quietUserEvents },
	});
});

afterAll(async () => {
	await connection?.close();
	await mock?.close();
});

beforeEach(() => {
	onLogin.mockClear();
});

/** A cookie jar: `Set-Cookie` headers in, a `Cookie` header out. */
function jar() {
	const cookies = new Map<string, string>();
	return {
		take(response: Response) {
			for (const line of response.headers.getSetCookie()) {
				const [pair] = line.split(";");
				const at = pair!.indexOf("=");
				const name = pair!.slice(0, at);
				const value = pair!.slice(at + 1);
				if (/max-age=0/i.test(line) || value === "") cookies.delete(name);
				else cookies.set(name, value);
			}
		},
		get: (name: string) => cookies.get(name),
		set: (name: string, value: string) => cookies.set(name, value),
		header: () =>
			[...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
	};
}

type Jar = ReturnType<typeof jar>;

function request(
	path: string,
	init: {
		method?: string;
		body?: unknown;
		cookies?: Jar;
		headers?: Record<string, string>;
	} = {},
): Request {
	return new Request(`${PUBLIC_URL}/api/auth${path}`, {
		method: init.method ?? "GET",
		headers: {
			"x-forwarded-for": "203.0.113.7",
			origin: PUBLIC_URL,
			...(init.body === undefined
				? {}
				: { "content-type": "application/json" }),
			...(init.cookies ? { cookie: init.cookies.header() } : {}),
			...init.headers,
		},
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
	});
}

/** Starts a sign-in; returns better-auth's response (the provider URL, or an error). */
function startSignIn(cookies: Jar, address = "203.0.113.7") {
	return auth.handler(
		request("/sign-in/social", {
			method: "POST",
			body: { provider: "oidc", callbackURL: "/" },
			cookies,
			headers: { "x-forwarded-for": address },
		}),
	);
}

/**
 * Signs `mockUser` in through the mock provider, with `acceptLanguage` on every request; returns
 * the cookie jar with the session.
 */
async function signIn(
	mockUser: string,
	{
		acceptLanguage = "en",
		cookies = jar(),
		address = `198.51.100.${Math.floor(Math.random() * 250)}`,
		callbackURL = "/",
		location = "/",
		using = auth,
	} = {},
): Promise<Jar> {
	const started = await using.handler(
		request("/sign-in/social", {
			method: "POST",
			body: { provider: "oidc", callbackURL },
			cookies,
			headers: { "x-forwarded-for": address },
		}),
	);
	expect(started.status).toBe(200);
	cookies.take(started);
	const { url } = (await started.json()) as { url: string };
	const authorize = new URL(url);
	authorize.searchParams.set("mock_user", mockUser);
	const fromProvider = await fetch(authorize, { redirect: "manual" });
	expect(fromProvider.status).toBe(302);
	const callback = new URL(fromProvider.headers.get("location")!);
	const done = await using.handler(
		request(`${callback.pathname.replace("/api/auth", "")}${callback.search}`, {
			cookies,
			headers: {
				"accept-language": acceptLanguage,
				"x-forwarded-for": address,
			},
		}),
	);
	expect(done.status).toBe(302);
	expect(done.headers.get("location")).toBe(location);
	cookies.take(done);
	return cookies;
}

async function sessionOf(cookies: Jar) {
	return auth.api.getSession({
		headers: new Headers({ cookie: cookies.header() }),
	});
}

describe("signing in through the OpenID Connect provider", () => {
	it("creates the user, an account with encrypted tokens and a session", async () => {
		mock.mock.upsertUser("ida", {
			name: "Ida Integration",
			email: "ida@example.org",
			groups: ["member"],
		});
		const cookies = await signIn("ida", { acceptLanguage: "de-DE,de;q=0.9" });
		const found = await sessionOf(cookies);
		expect(found?.user).toMatchObject({
			name: "Ida Integration",
			email: "ida@example.org",
			locale: "de",
		});
		expect(found?.user.id).toMatch(/^[0-9a-f-]{36}$/);
		const [stored] = await connection.db
			.select()
			.from(account)
			.where(eq(account.userId, found!.user.id));
		expect(stored).toMatchObject({
			providerId: "oidc",
			accountId: "ida",
			password: null,
		});
		expect(stored!.refreshToken).toBeTruthy();
		expect(stored!.refreshToken).not.toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
		expect(onLogin).toHaveBeenCalledExactlyOnceWith({
			userId: found!.user.id,
			sessionId: found!.session.id,
		});
	});

	it("keeps the language of the first sign-in at later sign-ins, and sets the language cookie", async () => {
		mock.mock.upsertUser("lena", {
			name: "Lena Later",
			email: "lena@example.org",
			groups: [],
			claims: { locale: "en" },
		});
		const first = jar();
		first.set(LOCALE_COOKIE, "de");
		await signIn("lena", { acceptLanguage: "en", cookies: first });
		expect(first.get(LOCALE_COOKIE)).toBe("de");

		const later = await signIn("lena", { acceptLanguage: "en" });
		const found = await sessionOf(later);
		expect(found?.user.locale).toBe("de");
		expect(later.get(LOCALE_COOKIE)).toBe("de");
		const rows = await connection.db.query.user.findMany({
			where: { email: "lena@example.org" },
		});
		expect(rows).toHaveLength(1);
		expect(onLogin).toHaveBeenCalledTimes(2);
	});

	it("sends a visitor whom a plugin refuses back to the sign-in page with the reason, without a session", async () => {
		mock.mock.upsertUser("rita", {
			name: "Rita Refused",
			email: "rita@example.org",
			groups: [],
		});
		refuseLogin.mockResolvedValueOnce("Nur für Mitglieder, 100 %");
		const cookies = await signIn("rita", {
			acceptLanguage: "de",
			location: "/login?error=refused",
		});
		const user = await connection.db.query.user.findFirst({
			where: { email: "rita@example.org" },
		});
		expect(refuseLogin).toHaveBeenLastCalledWith(user!.id, "de");
		expect(decodeURIComponent(cookies.get(LOGIN_REFUSED_COOKIE)!)).toBe(
			"Nur für Mitglieder, 100 %",
		);
		expect(await sessionOf(cookies)).toBeNull();
		expect(
			await connection.db.query.session.findMany({
				where: { userId: user!.id },
			}),
		).toEqual([]);
		expect(onLogin).not.toHaveBeenCalled();
		// Asked again at the next sign-in.
		const later = await signIn("rita");
		expect((await sessionOf(later))?.user.id).toBe(user!.id);
	});

	it("ends the session on sign-out", async () => {
		mock.mock.upsertUser("otto", {
			name: "Otto Out",
			email: "otto@example.org",
			groups: [],
		});
		const cookies = await signIn("otto");
		const out = await auth.api.signOut({
			headers: new Headers({ cookie: cookies.header() }),
			asResponse: true,
		});
		expect(out.status).toBe(200);
		expect(await sessionOf(cookies)).toBeNull();
	});
});

describe("the groups at sign-in", () => {
	it("writes the snapshot from the provider's token, which better-auth stored encrypted", async () => {
		mock.mock.upsertUser("gina", {
			name: "Gina Groups",
			email: "gina@example.org",
			groups: ["/board/members", "member"],
			preferred_username: "gina",
		});
		const cookies = await signIn("gina");
		const found = await sessionOf(cookies);
		expect(await auth.groups.read(found!.user.id)).toMatchObject({
			groups: new Set(["/board/members", "member"]),
		});
		const stored = await connection.db.query.user.findFirst({
			where: { id: found!.user.id },
		});
		expect(stored?.username).toBe("gina");
	});

	it("refreshes through better-auth's stored tokens and keeps them readable for better-auth", async () => {
		mock.mock.upsertUser("rita", {
			name: "Rita Refresh",
			email: "rita@example.org",
			groups: ["admin"],
		});
		const cookies = await signIn("rita");
		const { user: signedIn } = (await sessionOf(cookies))!;
		mock.mock.users.get("rita")!.groups = ["member"];
		// An old snapshot: refreshed long before the interval.
		await connection.db
			.update(userGroupSync)
			.set({ refreshedAt: Temporal.Instant.from("2020-01-01T00:00:00Z") })
			.where(eq(userGroupSync.userId, signedIn.id));
		expect(await auth.groups.current(signedIn.id)).toEqual({
			kind: "groups",
			groups: new Set(["member"]),
		});
		const stored = await connection.db.query.account.findFirst({
			where: { userId: signedIn.id },
		});
		expect(stored!.accessToken).not.toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
		const accessToken = await decryptOAuthToken(
			stored!.accessToken!,
			(await auth.$context) as never,
		);
		expect(accessToken.split(".")).toHaveLength(3);
	});

	it("ends on the no-groups page when the claim is missing, returning to the page afterwards", async () => {
		mock.mock.upsertUser("nora", {
			name: "Nora None",
			email: "nora@example.org",
		});
		const cookies = await signIn("nora", { location: "/no-groups" });
		expect(await sessionOf(cookies)).not.toBeNull();
		await signIn("nora", {
			callbackURL: "/meetings?x=1",
			location: "/no-groups?redirect=%2Fmeetings%3Fx%3D1",
		});
		const found = await sessionOf(cookies);
		expect(await auth.groups.read(found!.user.id)).toMatchObject({
			groups: new Set(),
		});
	});

	it("signs in without a snapshot when the groups cannot be read, and logs it", async () => {
		const log = {
			debug: vi.fn(),
			info: vi.fn(),
			warn: vi.fn(),
			error: vi.fn(),
		};
		const unreadable = createAuth({
			config: configFor(database, { PUBLIC_URL, OIDC_ISSUER: mock.url }),
			db: connection.db,
			log,
			groups: {
				events: quietUserEvents,
				provider: {
					verify: () => Promise.reject(new Error("keys unreachable")),
					userinfo: () => Promise.reject(new Error("unused")),
					tokenEndpoint: () => Promise.reject(new Error("unused")),
					authorizationEndpoint: () => Promise.reject(new Error("unused")),
				},
			},
		});
		mock.mock.upsertUser("ulla", {
			name: "Ulla Unread",
			email: "ulla@example.org",
			groups: ["member"],
		});
		const cookies = await signIn("ulla", { using: unreadable });
		const found = await sessionOf(cookies);
		expect(found).not.toBeNull();
		expect(await auth.groups.read(found!.user.id)).toMatchObject({
			groups: new Set(),
			refreshedAt: null,
		});
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ userId: found!.user.id }),
			"The groups could not be read at sign-in",
		);
	});
});

describe("a failed callback", () => {
	it("ends on the sign-in page, which shows that signing in failed", async () => {
		const response = await auth.handler(
			request("/callback/oidc?code=forged&state=forged"),
		);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toMatch(/^\/login\?error=/);
	});
});

describe("credential sign-in", () => {
	it("does not exist: every credential endpoint answers 404", async () => {
		for (const path of CREDENTIAL_PATHS) {
			const response = await auth.handler(
				request(path.replace(":token", "x"), {
					method: "POST",
					body: { email: "ida@example.org", password: "secret-password" },
				}),
			);
			expect(response.status, path).toBe(404);
		}
	});

	it("leaves no endpoint that takes a password or sends a sign-in link", () => {
		const paths = Object.values(auth.api)
			.map((endpoint) => (endpoint as { path?: string }).path)
			.filter((path): path is string => typeof path === "string");
		const open = paths.filter(
			(path) =>
				/password|email|username|magic|otp|sign-up|passkey|anonymous/.test(
					path,
				) && !CREDENTIAL_PATHS.includes(path),
		);
		expect(open).toEqual([]);
	});
});

describe("the sign-in rate limit", () => {
	it("allows three sign-ins per client address in ten seconds, counted in the database", async () => {
		const cookies = jar();
		const address = "192.0.2.55";
		const statuses = [];
		for (let i = 0; i < 4; i++)
			statuses.push((await startSignIn(cookies, address)).status);
		expect(statuses).toEqual([200, 200, 200, 429]);
		expect((await startSignIn(jar(), "192.0.2.56")).status).toBe(200);
		const rows = await connection.db.select().from(rateLimit);
		expect(rows.map((row) => row.key)).toEqual(
			expect.arrayContaining([expect.stringContaining("192.0.2.55")]),
		);
	});
});

describe("the user table", () => {
	it("needs a language", async () => {
		await expect(
			connection.db.insert(user).values({
				name: "No Locale",
				email: "nolocale@example.org",
			} as typeof user.$inferInsert),
		).rejects.toThrow();
	});
});

describe("configuration", () => {
	it("marks every cookie Secure when PUBLIC_URL is https", async () => {
		const https = createAuth({
			config: configFor(database, {
				PUBLIC_URL: "https://localhost:4173",
				OIDC_ISSUER: mock.url,
			}),
			db: connection.db,
			log: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
		});
		mock.mock.upsertUser("sina", {
			name: "Sina Secure",
			email: "sina@example.org",
			groups: [],
		});
		const started = await https.handler(
			new Request("https://localhost:4173/api/auth/sign-in/social", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					origin: "https://localhost:4173",
					"x-forwarded-for": "192.0.2.80",
				},
				body: JSON.stringify({ provider: "oidc", callbackURL: "/" }),
			}),
		);
		const state = started.headers.getSetCookie();
		const authorize = new URL(((await started.json()) as { url: string }).url);
		authorize.searchParams.set("mock_user", "sina");
		const callback = new URL(
			(await fetch(authorize, { redirect: "manual" })).headers.get("location")!,
		);
		const done = await https.handler(
			new Request(
				`https://localhost:4173${callback.pathname}${callback.search}`,
				{
					headers: {
						cookie: state.map((line) => line.split(";")[0]).join("; "),
						"x-forwarded-for": "192.0.2.80",
					},
				},
			),
		);
		const cookies = [...state, ...done.headers.getSetCookie()];
		expect(
			cookies.some((line) =>
				line.startsWith("__Secure-tingbok.session_token="),
			),
		).toBe(true);
		expect(cookies.some((line) => line.startsWith(`${LOCALE_COOKIE}=en`))).toBe(
			true,
		);
		for (const line of cookies) expect(line).toMatch(/; Secure/i);
	});

	it("logs when the provider cannot be reached, and finds it at the next sign-in", async () => {
		const log = {
			debug: vi.fn(),
			info: vi.fn(),
			warn: vi.fn(),
			error: vi.fn(),
		};
		const unreachable = createAuth({
			config: configFor(database, {
				PUBLIC_URL,
				OIDC_ISSUER: "http://127.0.0.1:9",
			}),
			db: connection.db,
			log,
		});
		const response = await unreachable.handler(
			request("/sign-in/social", {
				method: "POST",
				body: { provider: "oidc", callbackURL: "/" },
				headers: { "x-forwarded-for": "192.0.2.90" },
			}),
		);
		expect(response.status).not.toBe(200);
		expect(log.error).toHaveBeenCalledWith(
			expect.objectContaining({ source: "better-auth" }),
			expect.stringContaining("Discovery fetch failed"),
		);
	});

	it("gives a user created without a request the default language", async () => {
		const before = auth.options.databaseHooks!.user!.create!.before!;
		const result = await before(
			{
				id: "x",
				name: "N",
				email: "n@example.org",
				emailVerified: false,
				createdAt: dateFromInstant(Temporal.Instant.fromEpochMilliseconds(0)),
				updatedAt: dateFromInstant(Temporal.Instant.fromEpochMilliseconds(0)),
			},
			null,
		);
		expect(result).toMatchObject({ data: { locale: "en" } });
	});
});

describe("the user table", () => {
	it("cascades a deleted user to the sessions and accounts", () => {
		for (const table of [session, account]) {
			const [foreignKey] = getTableConfig(table).foreignKeys;
			expect(foreignKey!.reference().foreignTable).toBe(user);
			expect(foreignKey!.onDelete).toBe("cascade");
		}
	});
});
