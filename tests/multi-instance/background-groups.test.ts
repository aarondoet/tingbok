import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { useTestDatabase } from "../helpers/postgres.ts";
import { type Instance, startInstances } from "./harness.ts";
import { type Jar, mockUser, PUBLIC_URL, send, signIn } from "./session.ts";

/*
 * The background refresh of the groups on two instances. The queue's sweep ticks every minute on
 * one of the two instances at a time; a run refreshes every user with an unexpired session whose
 * snapshot is older than the refresh interval (1 second here), without any request.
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
	GROUPS_MAX_AGE_SECONDS: "3600",
	GROUPS_BACKGROUND_REFRESH_INTERVAL_SECONDS: "1",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

const ADDRESS = "198.51.100.9";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `check` (without requests, so only the queue acts) until it holds or time runs out. */
async function until(check: () => boolean, timeoutMs: number) {
	for (let elapsed = 0; !check(); elapsed += 500) {
		if (elapsed >= timeoutMs)
			throw new Error("The condition did not hold in time");
		await wait(500);
	}
}

/** Signs a new user with `groups` in on A; returns the mock user's id and the cookies. */
async function signInNew(name: string, groups: string[]) {
	const id = `bg-${randomUUID()}`;
	mockUser(mock, id, { name, email: `${id}@example.org`, groups });
	const cookies: Jar = await signIn(mock, id, a, a, ADDRESS);
	return { id, cookies };
}

it("refreshes an idle user's groups once per run on two instances, without a request", async () => {
	const idle = await signInNew("Ida Idle", ["member"]);
	mock.mock.users.get(idle.id)!.groups = ["member", "auditor"];

	// Nothing is requested while waiting: the first refresh is the queue's background run.
	await until(() => (mock.mock.refreshGrants.get(idle.id) ?? 0) >= 1, 240_000);
	await wait(3000);
	expect(mock.mock.refreshGrants.get(idle.id)).toBe(1);

	// The rotated refresh token of the background run was stored: a request on the other
	// instance refreshes again and stays signed in (a reused token would end the session).
	const response = await send(b, "/", {
		cookies: idle.cookies,
		address: ADDRESS,
	});
	expect(await response.text()).toContain("Signed in as Ida Idle");
}, 300_000);
