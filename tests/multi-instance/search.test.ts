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
import { Temporal } from "../../src/lib/time/temporal.ts";
import { type Instance, startInstances, until } from "./harness.ts";
import { mockUser, PUBLIC_URL, send, signIn } from "./session.ts";

/*
 * `builtin:search` on two instances: a signed-in user's searches are counted in one budget in PostgreSQL, so
 * requests alternating between the instances share the limit of 120 per minute. Counted per instance, both
 * would allow all 121 searches; the 121st is refused on whichever instance serves it.
 */

const LIMIT = 120; // The default `userRateLimitPerMinute` of the search plugin.
const REFUSED = "You have searched too often";
const ADDRESS = "198.51.100.90";

const database = await useTestDatabase();

/**
 * The budget is per minute on the clock (a fixed window). A burst that straddles the start of a minute is
 * split across two windows, and the 121st search is then allowed, so the test waits for the next minute
 * unless more than half of this one is left. The burst takes a few seconds.
 */
async function startEarlyInWindow(): Promise<void> {
	const secondsLeft =
		60 - (Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) % 60);
	if (secondsLeft < 30)
		await new Promise((done) => setTimeout(done, (secondsLeft + 1) * 1000));
}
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
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

/** Makes the search plugin active on an instance, as the test route does for the other plugins' tests. */
async function activate(instance: Instance): Promise<void> {
	const response = await fetch(
		`${instance.url}/test/plugin-pages?active=${encodeURIComponent("builtin:people,builtin:attendance,builtin:search")}`,
	);
	expect(response.status).toBe(200);
}

it("shares a signed-in user's search budget across both instances", async () => {
	await startEarlyInWindow();
	await activate(a);
	await activate(b);
	const id = `search-${randomUUID()}`;
	mockUser(mock, id, { name: "Searching User", email: `${id}@example.org` });
	const cookies = await signIn(mock, id, a, b, ADDRESS);
	// The activation reaches each instance over the bus; a page without a query runs no search and spends no budget.
	for (const instance of [a, b]) {
		await until(
			async () =>
				(
					await send(instance, "/x/builtin/search", {
						cookies,
						address: ADDRESS,
					})
				).status === 200,
		);
	}

	// LIMIT + 1 searches, alternating: each instance serves about half of them.
	const allowed: boolean[] = [];
	for (let i = 0; i <= LIMIT; i++) {
		const response = await send(
			i % 2 === 0 ? a : b,
			"/x/builtin/search?q=rats",
			{
				cookies,
				address: ADDRESS,
			},
		);
		expect(response.status).toBe(200);
		allowed.push(!(await response.text()).includes(REFUSED));
	}

	expect(allowed.slice(0, LIMIT).every(Boolean)).toBe(true);
	expect(allowed[LIMIT]).toBe(false);
}, 180_000);
