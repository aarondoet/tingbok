import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances } from "./harness.ts";
import { type Jar, mockUser, PUBLIC_URL, send, signIn } from "./session.ts";

/*
 * The groups snapshot on two instances: the groups are refreshed after 1 second, and kept for at
 * most 3 seconds while the provider is down (attempts pause for 1 second after a failure). The mock rotates refresh tokens and rejects a reused
 * one (revoking the whole family), as Keycloak does, so any double use would end the session.
 */
const database = await useTestDatabase();
const mock: RunningMockOidc = await startMockOidc(
	{
		...defaultOptions({}),
		keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
		rotateRefreshTokens: true,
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
	GROUPS_REFRESH_INTERVAL_SECONDS: "1",
	GROUPS_MAX_AGE_SECONDS: "3",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

beforeEach(() => {
	mock.mock.outage = undefined;
});

const ADDRESS = "198.51.100.7";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Signs a new user with `groups` in on A; returns the mock user's id and the cookies. */
async function signInNew(name: string, groups: string[], address = ADDRESS) {
	const id = `mi-${randomUUID()}`;
	mockUser(mock, id, { name, email: `${id}@example.org`, groups });
	const cookies = await signIn(mock, id, a, a, address);
	return { id, cookies };
}

/** The start page on `instance`: whether `name` is signed in, or where it redirects. */
async function visit(instance: Instance, cookies: Jar, name: string) {
	const response = await send(instance, "/", { cookies, address: ADDRESS });
	if (response.status === 303) {
		return { location: response.headers.get("location") };
	}
	return { signedIn: (await response.text()).includes(`Signed in as ${name}`) };
}

describe("refreshing the groups on two instances", () => {
	it("makes one provider call when both instances refresh one user at once", async () => {
		const { id, cookies } = await signInNew("Cora Concurrent", ["member"]);
		await wait(1100);
		const results = await Promise.all(
			[a, b, a, b, a, b].map((instance) =>
				visit(instance, cookies, "Cora Concurrent"),
			),
		);
		for (const result of results) expect(result).toEqual({ signedIn: true });
		expect(mock.mock.refreshGrants.get(id)).toBe(1);

		// The rotated token was stored once and works for the next refresh, on either instance.
		await wait(1100);
		expect(await visit(b, cookies, "Cora Concurrent")).toEqual({
			signedIn: true,
		});
		expect(mock.mock.refreshGrants.get(id)).toBe(2);
	});

	it("ends the session on every instance at the next check once the provider revokes it", async () => {
		const { id, cookies } = await signInNew("Rex Revoked", ["member"]);
		expect(await visit(b, cookies, "Rex Revoked")).toEqual({ signedIn: true });
		mock.mock.revoke(id);
		await wait(1100);
		expect(await visit(b, cookies, "Rex Revoked")).toEqual({
			location: "/login?error=session-ended",
		});
		// The session is gone from the database, so A no longer knows it either.
		expect(await visit(a, cookies, "Rex Revoked")).toEqual({
			location: "/login?error=signed-out",
		});
	});

	it("explains the ended session at the next page load on A when a background request on B ended it", async () => {
		const { id, cookies } = await signInNew(
			"Bea Background",
			["member"],
			// Its own address: sign-ins are limited per address.
			"198.51.100.8",
		);
		mock.mock.revoke(id);
		await wait(1100);
		// Any request that is not a page load: the user does not see its answer.
		const background = await send(b, "/no-such-endpoint", {
			cookies,
			address: ADDRESS,
			form: {},
		});
		cookies.take(background);
		const explained = await send(a, "/", { cookies, address: ADDRESS });
		expect(explained.headers.get("location")).toBe("/login?error=signed-out");
		// It is explained once: that answer clears the cookie.
		cookies.take(explained);
		expect(await visit(a, cookies, "Bea Background")).toEqual({
			signedIn: false,
		});
	});

	it("keeps the last groups while the provider is down, then asks to sign in again", async () => {
		const { cookies } = await signInNew("Otto Outage", ["member"]);
		mock.mock.outage = 503;
		await wait(1500);
		expect(await visit(a, cookies, "Otto Outage")).toEqual({ signedIn: true });
		expect(await visit(b, cookies, "Otto Outage")).toEqual({ signedIn: true });
		await wait(1600);
		expect(await visit(b, cookies, "Otto Outage")).toEqual({
			location: "/login?error=session-expired",
		});
		expect(await visit(a, cookies, "Otto Outage")).toEqual({
			location: "/login?error=signed-out",
		});
	});
});
