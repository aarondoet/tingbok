import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { startInstances } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * A plugin's database on two instances (SPEC §8.6, docs/adr/0036): the plugin is provisioned once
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
	expect(onA.relayed + onB.relayed).toBe(40);
	const [row] = await database.sql`
		SELECT count(*)::int AS n FROM event_outbox WHERE name = 'fixture:multi.ping'`;
	expect(row!.n).toBe(40);
	const [left] = await database.sql`
		SELECT count(*)::int AS n FROM "plugin_fixture_multi"."_outbox"`;
	expect(left!.n).toBe(0);
});
