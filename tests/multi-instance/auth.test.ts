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
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances } from "./harness.ts";

/** Where users believe the app is: both instances are configured with it, as behind a proxy. */
const PUBLIC_URL = "http://localhost:4173";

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

/** A cookie jar: `Set-Cookie` headers in, a `Cookie` header out. */
function jar() {
	const cookies = new Map<string, string>();
	return {
		take(response: Response) {
			for (const line of response.headers.getSetCookie()) {
				const [pair] = line.split(";");
				const at = pair!.indexOf("=");
				const value = pair!.slice(at + 1);
				if (value === "" || /max-age=0/i.test(line)) {
					cookies.delete(pair!.slice(0, at));
				} else cookies.set(pair!.slice(0, at), value);
			}
		},
		header: () =>
			[...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
	};
}
type Jar = ReturnType<typeof jar>;

/** A request to `instance` for a path of the app, as the browser at `address` would send it. */
function send(
	instance: Instance,
	path: string,
	{
		cookies,
		address,
		form,
	}: { cookies: Jar; address: string; form?: Record<string, string> },
): Promise<Response> {
	return fetch(`${instance.url}${path}`, {
		method: form ? "POST" : "GET",
		redirect: "manual",
		headers: {
			cookie: cookies.header(),
			"x-forwarded-for": address,
			...(form ? { origin: PUBLIC_URL } : {}),
		},
		body: form ? new URLSearchParams(form) : undefined,
	});
}

/** Starts signing in on `instance`; returns its answer (a redirect to the provider or the sign-in page). */
async function startSignIn(instance: Instance, cookies: Jar, address: string) {
	const response = await send(instance, "/auth/sign-in", {
		cookies,
		address,
		form: { redirect: "/" },
	});
	cookies.take(response);
	expect(response.status).toBe(303);
	return response.headers.get("location")!;
}

/** Signs a new user in: starts on `start`, comes back from the provider to `finish`. */
async function signIn(start: Instance, finish: Instance): Promise<Jar> {
	const id = `mi-${randomUUID()}`;
	mock.mock.upsertUser(id, {
		name: "Mira Multi",
		email: `${id}@example.org`,
		groups: [],
	});
	const cookies = jar();
	const address = "198.51.100.1";
	const authorize = new URL(await startSignIn(start, cookies, address));
	expect(authorize.origin).toBe(mock.url);
	authorize.searchParams.set("mock_user", id);
	const callback = new URL(
		(await fetch(authorize, { redirect: "manual" })).headers.get("location")!,
	);
	expect(callback.origin).toBe(PUBLIC_URL);
	const done = await send(finish, `${callback.pathname}${callback.search}`, {
		cookies,
		address,
	});
	expect(done.status).toBe(302);
	expect(done.headers.get("location")).toBe("/");
	cookies.take(done);
	return cookies;
}

async function signedInOn(instance: Instance, cookies: Jar): Promise<boolean> {
	const html = await (
		await send(instance, "/", { cookies, address: "198.51.100.1" })
	).text();
	return html.includes("Signed in as Mira Multi");
}

describe("sessions on two instances", () => {
	it("a sign-in started on A completes on B, and the session is valid on both", async () => {
		const cookies = await signIn(a, b);
		expect(await signedInOn(a, cookies)).toBe(true);
		expect(await signedInOn(b, cookies)).toBe(true);
	});

	it("signing out on B ends the session on A at once", async () => {
		const cookies = await signIn(a, a);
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
