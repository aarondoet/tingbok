import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * A plugin's database on two instances (docs/adr/0036): the plugin is provisioned once
 * when both instances ask for it at the same time, and its events are relayed to the core outbox
 * exactly once across both, even when both relay at the same moment.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
});

const folder = mkdtempSync(join(tmpdir(), "tingbok-plugin-multi-"));
mkdirSync(join(folder, "20261206120000_events"));
writeFileSync(
	join(folder, "20261206120000_events", "migration.sql"),
	"CREATE TABLE events (id integer PRIMARY KEY);",
);

async function call<T>(url: string, query: string): Promise<T> {
	const response = await fetch(`${url}/test/plugin-db?${query}`);
	expect(response.status).toBe(200);
	return (await response.json()) as T;
}

it("provisions the plugin once when both instances ask at the same time", async () => {
	const query = `op=provision&id=fixture:multi&folder=${encodeURIComponent(folder)}`;
	const [first, second] = await Promise.all([
		call<{ applied: number; version: number }>(a!.url, query),
		call<{ applied: number; version: number }>(b!.url, query),
	]);
	expect(first.applied + second.applied).toBe(1);
	expect(first.version).toBe(1);
	expect(second.version).toBe(1);
});

it("relays each plugin event to the core outbox once, across both instances", async () => {
	await call(a!.url, "op=emit&id=fixture:multi&name=fixture:multi.ping&n=40");
	const [onA, onB] = await Promise.all([
		call<{ relayed: number }>(a!.url, "op=relay"),
		call<{ relayed: number }>(b!.url, "op=relay"),
	]);
	// The relay counts every plugin's events, and the search plugin adds one of its own some seconds after the
	// start. That each event of this plugin arrived once is what the outbox shows.
	expect(onA.relayed + onB.relayed).toBeGreaterThanOrEqual(40);
	const [row] = await database.sql`
		SELECT count(*)::int AS n FROM event_outbox WHERE name = 'fixture:multi.ping'`;
	expect(row!.n).toBe(40);
	const [left] = await database.sql`
		SELECT count(*)::int AS n FROM "plugin_fixture_multi"."_outbox"`;
	expect(left!.n).toBe(0);
});

it("delivers a plugin event to its subscriber once across both instances", async () => {
	const name = "builtin:printer/test.ping";
	await call(a!.url, `op=observe&id=builtin:printer&name=${name}`);
	await call(b!.url, `op=observe&id=builtin:printer&name=${name}`);
	await call(a!.url, `op=emit&id=builtin:printer&name=${name}&n=20`);
	await Promise.all([call(a!.url, "op=relay"), call(b!.url, "op=relay")]);

	const observedOn = async () => [
		...(
			await call<{ events: { i: number }[] }>(
				a!.url,
				`op=observed&name=${name}`,
			)
		).events,
		...(
			await call<{ events: { i: number }[] }>(
				b!.url,
				`op=observed&name=${name}`,
			)
		).events,
	];
	await until(async () => (await observedOn()).length >= 20);
	// Give a duplicate delivery the chance to show up.
	await new Promise((resolve) => setTimeout(resolve, 1500));
	const indexes = (await observedOn())
		.map((event) => event.i)
		.toSorted((x, y) => x - y);
	expect(indexes).toEqual(Array.from({ length: 20 }, (_, index) => index));
});

it("delivers a plugin event within seconds of its commit, and once, without waiting for the relay's schedule", async () => {
	const name = "builtin:printer/test.fast";
	await call(a!.url, `op=observe&id=builtin:printer&name=${name}`);
	await call(b!.url, `op=observe&id=builtin:printer&name=${name}`);
	const observedOn = async () =>
		(
			await Promise.all(
				[a!, b!].map(({ url }) =>
					call<{ events: { i: number }[] }>(url, `op=observed&name=${name}`),
				),
			)
		).flatMap(({ events }) => events);
	const record = (url: string) =>
		call(url, `op=record&id=builtin:printer&name=${name}&n=10`);

	// Twice, so that no more than one of them can be the work of the schedule, which runs every minute.
	for (const round of [1, 2]) {
		const started = performance.now();
		await Promise.all([record(a!.url), record(b!.url)]);
		await until(async () => (await observedOn()).length >= round * 20, 15_000);
		expect(performance.now() - started).toBeLessThan(15_000);
	}
	// Give a duplicate delivery the chance to show up.
	await new Promise((resolve) => setTimeout(resolve, 1500));
	expect(await observedOn()).toHaveLength(40);
	// One event of the outbox per recorded event: both instances asked for the relay, and it moved each once.
	const [row] = await database.sql`
		SELECT count(*)::int AS n FROM event_outbox WHERE name = ${name}`;
	expect(row!.n).toBe(40);
}, 60_000);
