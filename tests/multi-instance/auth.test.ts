import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { dbConnectionOptions } from "#lib/server/config.ts";
import { connect } from "#lib/server/db/client.ts";
import { configFor } from "../helpers/db.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances } from "./harness.ts";
import {
	type Jar,
	jar,
	mockUser,
	PUBLIC_URL,
	send,
	signIn,
	startSignIn,
} from "./session.ts";

const database = await useTestDatabase();
const mock: RunningMockOidc = await startMockOidc(
	{
		...defaultOptions({}),
		keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
	},
	{ port: 0, host: "127.0.0.1" },
);
afterAll(() => mock.close());
mock.mock.options.issuer = mock.url;
const [a, b] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	// Lets each test choose its client address.
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

/** Signs a new user in: starts on `start`, comes back from the provider to `finish`. */
function signInNew(start: Instance, finish: Instance): Promise<Jar> {
	const id = `mi-${randomUUID()}`;
	mockUser(mock, id, { name: "Mira Multi", email: `${id}@example.org` });
	return signIn(mock, id, start, finish);
}

async function signedInOn(instance: Instance, cookies: Jar): Promise<boolean> {
	const html = await (
		await send(instance, "/", { cookies, address: "198.51.100.1" })
	).text();
	return html.includes("Signed in as Mira Multi");
}

describe("sessions on two instances", () => {
	it("a sign-in started on A completes on B, and the session is valid on both", async () => {
		const cookies = await signInNew(a, b);
		expect(await signedInOn(a, cookies)).toBe(true);
		expect(await signedInOn(b, cookies)).toBe(true);
	});

	it("signing out on B ends the session on A at once", async () => {
		const cookies = await signInNew(a, a);
		expect(await signedInOn(b, cookies)).toBe(true);
		const out = await send(b, "/auth/sign-out", {
			cookies,
			address: "198.51.100.1",
			form: {},
		});
		expect(out.status).toBe(303);
		expect(await signedInOn(a, cookies)).toBe(false);
	});
});

describe("signing in again to confirm a step on two instances", () => {
	it("an attempt started on A is finished on B, and counts for both", async () => {
		const id = `mi-${randomUUID()}`;
		mockUser(mock, id, { name: "Mira Multi", email: `${id}@example.org` });
		const address = "198.51.100.77";
		const cookies = await signIn(mock, id, a, a, address);
		const attempt = async (as: string) => {
			const started = await send(a, "/auth/confirm", {
				cookies,
				address,
				form: { redirect: "/settings" },
			});
			expect(started.status).toBe(303);
			cookies.take(started);
			const authorize = new URL(started.headers.get("location")!);
			expect(authorize.origin).toBe(mock.url);
			authorize.searchParams.set("mock_user", as);
			const callback = new URL(
				(await fetch(authorize, { redirect: "manual" })).headers.get(
					"location",
				)!,
			);
			const done = await send(b, `${callback.pathname}${callback.search}`, {
				cookies,
				address,
			});
			cookies.take(done);
			return done.headers.get("location");
		};
		const connection = connect(dbConnectionOptions(configFor(database).db), 1);
		const confirmed = async () =>
			(await connection.db.query.user.findFirst({
				where: { email: `${id}@example.org` },
				with: { sessions: { columns: { confirmedAt: true } } },
			}))!.sessions.map(({ confirmedAt }) => confirmedAt !== null);
		try {
			const other = `mi-${randomUUID()}`;
			mockUser(mock, other, { name: "Otto", email: `${other}@example.org` });
			expect(await attempt(other)).toBe(
				"/confirm?redirect=%2Fsettings&error=other-user",
			);
			expect(await confirmed()).toEqual([false]);
			expect(await attempt(id)).toBe("/settings");
			expect(await confirmed()).toEqual([true]);
			// The session goes on, on both.
			expect(await signedInOn(a, cookies)).toBe(true);
			expect(await signedInOn(b, cookies)).toBe(true);
		} finally {
			await connection.close();
		}
	});
});

describe("ending the other sessions on two instances", () => {
	it("signing out everywhere else on A ends the other session on B at once and keeps this one", async () => {
		const id = `mi-${randomUUID()}`;
		mockUser(mock, id, { name: "Mira Multi", email: `${id}@example.org` });
		const here = await signIn(mock, id, a, a);
		const there = await signIn(mock, id, b, b, "198.51.100.2");
		expect(await signedInOn(b, there)).toBe(true);
		// The sessions page's form, posted as a browser without JavaScript would.
		const page = await (
			await send(a, "/account/sessions", {
				cookies: here,
				address: "198.51.100.1",
			})
		).text();
		const action =
			/<form[^>]*action="([^"]+)"[^>]*>(?:(?!<\/form>)[\s\S])*Sign out everywhere else/.exec(
				page,
			)?.[1];
		expect(action).toBeDefined();
		const posted = await send(
			a,
			`/account/sessions${action!.replaceAll("&amp;", "&")}`,
			{ cookies: here, address: "198.51.100.1", form: {} },
		);
		expect(posted.status).toBeLessThan(400);
		expect(await signedInOn(b, there)).toBe(false);
		expect(await signedInOn(b, here)).toBe(true);
		expect(await signedInOn(a, here)).toBe(true);
	});
});

describe("user language settings on two instances", () => {
	it("a language change on A is used by a separate session on B", async () => {
		const id = `mi-${randomUUID()}`;
		mockUser(mock, id, { name: "Mira Locale", email: `${id}@example.org` });
		const here = await signIn(mock, id, a, a, "198.51.100.10");
		const there = await signIn(mock, id, b, b, "198.51.100.11");
		const settings = await send(a, "/settings", {
			cookies: here,
			address: "198.51.100.10",
		});
		expect(settings.status).toBe(200);
		const html = await settings.text();
		const action =
			/<form[^>]*action="([^"]+)"[^>]*>(?:(?!<\/form>)[\s\S])*Language/.exec(
				html,
			)?.[1];
		expect(action).toBeDefined();
		// The remote form names its field after the form ID, so read the name from the page.
		const field = /<select[^>]*\sname="([^"]+)"/.exec(html)?.[1];
		expect(field).toBeDefined();
		const changed = await send(
			a,
			`/settings${action!.replaceAll("&amp;", "&")}`,
			{
				cookies: here,
				address: "198.51.100.10",
				form: { [field!]: "de" },
			},
		);
		expect(changed.status).toBeLessThan(400);

		const onB = await (
			await send(b, "/settings", {
				cookies: there,
				address: "198.51.100.11",
			})
		).text();
		expect(onB).toContain('<html lang="de"');
		expect(onB).toContain("Einstellungen");
	});
});

describe("the sign-in rate limit on two instances", () => {
	it("counts sign-ins from one address on both instances together", async () => {
		const address = "203.0.113.200";
		const locations = [];
		for (const instance of [a, b, a, b]) {
			locations.push(await startSignIn(instance, jar(), address));
		}
		expect(locations.slice(0, 3).every((url) => url.startsWith(mock.url))).toBe(
			true,
		);
		expect(locations[3]).toBe("/login?error=rate-limited");
		// Another address is not affected.
		expect(await startSignIn(a, jar(), "203.0.113.201")).toMatch(
			new RegExp(`^${mock.url}`),
		);
	});
});
