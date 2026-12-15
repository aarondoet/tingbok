import { expect, it } from "vitest";
import { KEY_REQUESTS_PER_MINUTE } from "../../src/lib/server/api-keys/service.ts";
import { Temporal } from "../../src/lib/time/temporal.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * System API keys on two instances that share one database: a key created on one instance works
 * on the other, a revoked key is refused by both at once, and a key that has expired is refused
 * while its row stays in the list. Every use is audited once, whichever instance served it, and the
 * per-minute budget of a key is counted across both instances.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

// raw-sql: the administrator who creates the keys, as better-auth writes the user row.
const [admin] = await database.sql`
	INSERT INTO "user" (name, email, locale) VALUES ('Ada', 'ada-keys@example.org', 'en')
	RETURNING id`;
const userId = admin!.id as string;

type Created = { id: string; secret: string };

async function create(
	url: string,
	expiresInSeconds?: number,
): Promise<Created> {
	const query = new URLSearchParams({ op: "create", userId });
	if (expiresInSeconds !== undefined) {
		query.set("expiresInSeconds", String(expiresInSeconds));
	}
	const response = await fetch(`${url}/test/api-keys?${query}`);
	expect(response.status).toBe(200);
	return (await response.json()) as Created;
}

async function verify(url: string, secret: string): Promise<number> {
	const response = await fetch(`${url}/test/api-keys?op=verify`, {
		headers: { authorization: `Bearer ${secret}` },
	});
	return response.status;
}

async function revoke(url: string, id: string): Promise<boolean> {
	const query = new URLSearchParams({ op: "revoke", id, userId });
	const response = await fetch(`${url}/test/api-keys?${query}`);
	expect(response.status).toBe(200);
	return ((await response.json()) as { revoked: boolean }).revoked;
}

it("accepts an active key on every instance and refuses a revoked one on both", async () => {
	const key = await create(a!.url);
	expect(await verify(b!.url, key.secret)).toBe(200);
	expect(await verify(a!.url, key.secret)).toBe(200);

	expect(await revoke(b!.url, key.id)).toBe(true);
	expect(await verify(a!.url, key.secret)).toBe(401);
	expect(await verify(b!.url, key.secret)).toBe(401);
	expect(await revoke(a!.url, key.id)).toBe(false);
});

it("refuses an expired key on every instance", async () => {
	// Created already expired (a negative lifetime), so the test does not wait for a clock.
	const key = await create(b!.url, -60);
	expect(await verify(a!.url, key.secret)).toBe(401);
	expect(await verify(b!.url, key.secret)).toBe(401);
});

it("audits each accepted use once, whichever instance served it", async () => {
	const key = await create(a!.url);
	await verify(a!.url, key.secret);
	await verify(b!.url, key.secret);
	await verify(b!.url, "tbk_not-a-key");
	const uses = await database.sql`
		-- raw-sql: counting the audit entries of one key, which the test reads back.
		SELECT count(*)::int AS count FROM audit_log
		WHERE action = 'core:token.used' AND target_id = ${key.id}`;
	expect(uses[0]!.count).toBe(2);
});

it("counts a key's requests together across both instances, and answers 429 once the budget is spent", async () => {
	// The budget is per minute on the clock, so the test starts early in a window to finish inside it.
	const secondsLeft =
		60 - (Math.floor(Temporal.Now.instant().epochMilliseconds / 1000) % 60);
	if (secondsLeft < 30)
		await new Promise((done) => setTimeout(done, (secondsLeft + 1) * 1000));

	const key = await create(a!.url);
	for (let i = 0; i < KEY_REQUESTS_PER_MINUTE; i++) {
		expect(await verify(i % 2 === 0 ? a!.url : b!.url, key.secret)).toBe(200);
	}
	for (const url of [a!.url, b!.url]) {
		const response = await fetch(`${url}/test/api-keys?op=verify`, {
			headers: { authorization: `Bearer ${key.secret}` },
		});
		expect(response.status).toBe(429);
		const retryAfter = Number(response.headers.get("retry-after"));
		expect(retryAfter).toBeGreaterThanOrEqual(1);
		expect(retryAfter).toBeLessThanOrEqual(60);
	}
}, 60_000);
