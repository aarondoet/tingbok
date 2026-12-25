import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { afterAll, expect, it } from "vitest";
import { readAtom } from "../../../../tests/helpers/feed-validity.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	type Published,
	SEED_BODY,
	SEED_TITLE,
} from "../../../../tests/helpers/publish-seed.ts";
import {
	type Instance,
	startInstances,
	until,
} from "../../../../tests/multi-instance/harness.ts";
import {
	mockUser,
	PUBLIC_URL,
	send,
	signIn,
} from "../../../../tests/multi-instance/session.ts";

/*
 * The entries of a feed are cached on each instance. What one instance publishes or unpublishes must reach the
 * feed of the other through the bus, well before the cached entries would expire by themselves (30 seconds).
 */
const SOONER_THAN_EXPIRY = 10_000;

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
const [first, second] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
})) as [Instance, Instance];

const FEED = "/api/v1/plugins/tingbok/feeds/atom.xml";
const titlesOn = async ({ url }: Instance) => {
	const response = await fetch(`${url}${FEED}`);
	expect(response.status).toBe(200);
	return readAtom(await response.text()).entries.map((entry) => entry.title);
};

it("shows on every instance what one of them published, and drops what one of them unpublished", async () => {
	const enabled = await fetch(
		`${first.url}/test/plugin-pages?active=builtin:motions,tingbok:feeds`,
	);
	expect(enabled.status).toBe(200);
	await until(async () => (await fetch(`${second.url}${FEED}`)).ok);
	// Both instances have an empty feed cached now.
	expect(await titlesOn(first)).toEqual([]);
	expect(await titlesOn(second)).toEqual([]);

	const seeded = await fetch(`${first.url}/test/confidential`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(SEED_BODY),
	});
	expect(seeded.status).toBe(200);
	const { slug } = (await seeded.json()) as Published;
	const shows = (count: number) => async () =>
		(await titlesOn(second)).length === count;
	await until(shows(1), SOONER_THAN_EXPIRY);
	expect(await titlesOn(second)).toEqual([SEED_TITLE]);

	const admin = `feeds-admin-${randomUUID().slice(0, 6)}`;
	mockUser(mock, admin, {
		name: "Ada Admin",
		email: `${admin}@example.org`,
		groups: ["admin"],
	});
	const address = "198.51.100.41";
	const cookies = await signIn(mock, admin, first, first, address);
	const path = `/protocols/${slug}`;
	const html = await (await send(first, path, { cookies, address })).text();
	const form =
		/<form[^>]*action="([^"]*unpublish[^"]*)"[^>]*>([\s\S]*?)<\/form>/i.exec(
			html,
		)!;
	const fields = Object.fromEntries(
		[...form[2]!.matchAll(/<input[^>]*>/g)].map(([input]) => [
			/name="([^"]*)"/.exec(input)![1]!,
			/value="([^"]*)"/.exec(input)?.[1] ?? "",
		]),
	);
	// Read again right before, so that the entry is cached when the other instance unpublishes it.
	expect(await titlesOn(second)).toEqual([SEED_TITLE]);
	const unpublished = await send(
		first,
		`${path}${form[1]!.replaceAll("&amp;", "&")}`,
		{ cookies, address, form: fields },
	);
	expect(unpublished.status).toBe(303);
	await until(shows(0), SOONER_THAN_EXPIRY);
	expect(await titlesOn(first)).toEqual([]);
});
