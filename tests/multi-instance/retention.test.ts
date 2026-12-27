import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { announceMeetingType, startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * `builtin:retention` on two instances that are asked for a run at the same moment: one of them works, the other
 * leaves it to the first. Every record is marked once, purged once and reported to other plugins once, and no two
 * runs overlap.
 */
const database = await useTestDatabase();
const [a, b] = await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: "http://127.0.0.1:9",
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	BUS_HEARTBEAT_INTERVAL_SECONDS: "1",
	BUS_HEARTBEAT_TIMEOUT_SECONDS: "3",
});

const COUNT = 50;
// raw-sql: a meeting type with old planned protocols, and one that is not old enough.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Retention', 'RT') RETURNING id`;
const typeId = type!.id as string;
await announceMeetingType([a!, b!], typeId);
const add = (date: string) => database.sql`
	INSERT INTO protocol (slug, type_id, status, starts_at_local, date_only)
	VALUES (${`rt-${randomUUID().slice(0, 8)}-${date}`}, ${typeId}, 'planned', ${`${date} 18:00:00`}, false)`;
for (let index = 0; index < COUNT; index++) await add("2020-01-06");
await add("2999-01-06");

const activate = async (url: string) => {
	const response = await fetch(
		`${url}/test/plugin-pages?active=${encodeURIComponent("builtin:retention")}`,
	);
	expect(response.status).toBe(200);
};
/** Asks both instances for a run at once, twice each. */
const runEverywhere = async () => {
	const responses = await Promise.all(
		[a!, b!, a!, b!].map(({ url }) => fetch(`${url}/test/retention`)),
	);
	expect(responses.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
};
/** What all runs together did to the protocols. */
const total = async (field: "marked" | "purged" | "failed") => {
	const rows = await database.sql`
		SELECT counts FROM plugin_builtin_retention.run WHERE state = 'done'`;
	return rows.reduce(
		(sum, { counts }) =>
			sum +
			((counts as Record<string, Record<string, number>>)["core/protocols"]?.[
				field
			] ?? 0),
		0,
	);
};

it("marks and purges every record once when two instances run at the same time", async () => {
	await activate(a!.url);
	await until(async () => {
		const response = await fetch(`${b!.url}/test/plugin-pages`);
		const state = (await response.json()) as { active: string[] };
		return state.active.includes("builtin:retention");
	});
	await database.sql`
		INSERT INTO plugin_builtin_retention.policy (dataset, status, days)
		VALUES ('core/protocols', 'planned', 365)`;

	await runEverywhere();
	expect(await total("marked")).toBe(COUNT);
	expect(await total("purged")).toBe(0);

	await database.sql`
		UPDATE plugin_builtin_retention.mark SET at = now() - interval '31 days'`;
	await runEverywhere();
	expect(await total("purged")).toBe(COUNT);
	expect(await total("marked")).toBe(COUNT);
	expect(await total("failed")).toBe(0);
	const left = await database.sql`SELECT slug FROM protocol`;
	expect(left).toHaveLength(1);
	const deleted = await database.sql`
		SELECT count(*)::int AS n FROM audit_log WHERE action = 'core:protocol.deleted'`;
	expect(deleted[0]!.n).toBe(COUNT);

	// A relay moves the events of the plugin into the outbox of the app shortly after each purge.
	await until(async () => {
		const [row] = await database.sql`
			SELECT count(*)::int AS n FROM plugin_builtin_retention._outbox`;
		return row!.n === 0;
	});
	const events = await database.sql`
		SELECT payload FROM event_outbox WHERE name = 'builtin:retention/records.purged'`;
	const reported = events.flatMap(
		({ payload }) => (payload as { recordIds: string[] }).recordIds,
	);
	expect(reported).toHaveLength(COUNT);
	expect(new Set(reported).size).toBe(COUNT);

	const overlapping = await database.sql`
		SELECT 1 FROM plugin_builtin_retention.run x
		JOIN plugin_builtin_retention.run y
			ON x.id < y.id AND x.started_at < y.finished_at AND y.started_at < x.finished_at`;
	expect(overlapping).toHaveLength(0);
});
