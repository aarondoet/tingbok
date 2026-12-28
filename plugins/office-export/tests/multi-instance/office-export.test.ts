import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { afterAll, expect, it } from "vitest";
import { readOffice } from "../../../../tests/helpers/office.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	type Published,
	SEED_BODY,
} from "../../../../tests/helpers/publish-seed.ts";
import {
	type Instance,
	startInstances,
	until,
} from "../../../../tests/multi-instance/harness.ts";
import { PUBLIC_URL } from "../../../../tests/multi-instance/session.ts";

/*
 * Every instance has pandoc from its image and keeps nothing between two requests, so any of them can answer. What
 * they share is the count of the downloads of one address.
 */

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
const instances = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];
const [first, second] = instances;

const ask = ({ url }: Instance, slug: string, address: string) =>
	fetch(
		`${url}/api/v1/plugins/tingbok/office-export/protocols/${slug}/export.docx`,
		{ headers: { "x-forwarded-for": address } },
	);

it("makes the documents on every instance, and counts the downloads over all of them", async () => {
	const enabled = await fetch(
		`${first.url}/test/plugin-pages?active=builtin:motions,tingbok:office-export`,
	);
	expect(enabled.status).toBe(200);
	const seeded = await fetch(`${first.url}/test/confidential`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(SEED_BODY),
	});
	expect(seeded.status).toBe(200);
	const { slug } = (await seeded.json()) as Published;
	await until(async () => (await ask(second, slug, "198.51.100.1")).ok);
	for (const instance of instances) {
		const response = await ask(instance, slug, "198.51.100.2");
		expect(response.status).toBe(200);
		const bytes = new Uint8Array(await response.arrayBuffer());
		expect((await readOffice(bytes, "docx")).text).toContain(
			"The motion text.",
		);
	}

	// 30 a minute. The window may end in between, so more than one window's worth is asked for.
	const statuses: number[] = [];
	for (let i = 0; i < 62 && !statuses.includes(429); i++) {
		const answer = await ask(instances[i % 2]!, "nothing", "198.51.100.3");
		statuses.push(answer.status);
	}
	expect(statuses.at(-1)).toBe(429);
	// Counted by each instance for itself, the limit would be reached after 60 at the earliest.
	expect(statuses.length).toBeLessThan(62);
});
