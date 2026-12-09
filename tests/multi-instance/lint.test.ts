import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * Plugin lint rules across instances: a setting changed on one instance changes the result of a plugin's
 * lint rule on the other at once, through the bus's cache invalidation. The rule never sees the secret.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

type Lint = { ruleIds: string[] };

/** The plugin's diagnostics only: the text has no front matter, so the core rules report too. */
const fixture = (ruleIds: string[]) =>
	ruleIds.filter((id) => id.startsWith("fixture:"));

async function call<T>(url: string, query: string): Promise<T> {
	const response = await fetch(`${url}/test/lint?${query}`);
	expect(response.status).toBe(200);
	return (await response.json()) as T;
}

async function write(url: string, patch: unknown) {
	await call(url, `op=set&patch=${encodeURIComponent(JSON.stringify(patch))}`);
}

const TEXT = "We need this asap, and later too.";

it("applies a changed setting of a plugin's lint rule on the other instance at once, and never shows it the secret", async () => {
	await write(a!.url, { phrase: "asap", token: "secret-one" });
	// Instance B reads the settings now, which fills its cache.
	expect(
		fixture(
			(await call<Lint>(b!.url, `op=lint&text=${encodeURIComponent(TEXT)}`))
				.ruleIds,
		),
	).toEqual(["fixture:lint/phrase:asap"]);

	await write(a!.url, { phrase: "later" });
	// No waiting for the time to live: the bus drops B's cached entry as soon as A commits. The poll
	// only allows for delivery, and it stops well before the 30-second time to live.
	const deadline = performance.now() + 2_000;
	let result = await call<Lint>(
		b!.url,
		`op=lint&text=${encodeURIComponent(TEXT)}`,
	);
	while (!fixture(result.ruleIds).includes("fixture:lint/phrase:later")) {
		if (performance.now() > deadline)
			throw new Error("B still uses the old phrase");
		await new Promise((resolve) => setTimeout(resolve, 50));
		result = await call<Lint>(
			b!.url,
			`op=lint&text=${encodeURIComponent(TEXT)}`,
		);
	}
	expect(fixture(result.ruleIds)).toEqual(["fixture:lint/phrase:later"]);
	// The rule's snapshot holds no secret, so it reports no leak on either instance.
	for (const url of [a!.url, b!.url]) {
		const found = await call<Lint>(
			url,
			`op=lint&text=${encodeURIComponent(TEXT)}`,
		);
		expect(fixture(found.ruleIds)).not.toContain("fixture:lint/phrase:leaked");
	}
});
