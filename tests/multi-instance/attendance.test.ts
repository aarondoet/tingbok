import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { announceMeetingType, startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * `builtin:attendance` on two instances: the attendance rows of a protocol follow its text, whichever
 * instance indexes it. An attendee without an id is given one person id once, and the rows are rebuilt
 * from the newest text however the index runs and the rebuilds interleave, so the projection holds exactly
 * one row per attendee entry and the people registry one guest.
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

// raw-sql: a meeting type and a planned protocol, the parents of the attendance rows.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Attendance', 'AT') RETURNING id`;
await announceMeetingType([a!, b!], type!.id as string);
const [protocol] = await database.sql`
	INSERT INTO protocol (slug, type_id)
	VALUES (${`att-${randomUUID().slice(0, 8)}-2026-12-10`}, ${type!.id as string})
	RETURNING id`;
const protocolId = protocol!.id as string;

const GUEST = `Gerda ${randomUUID().slice(0, 8)}`;
const HEAD = `---\nattendees:\n  - { guest: ${GUEST} }\n---\n\n## Agenda\n`;

/** Activates people and attendance on an instance (the test route's admin commands). */
async function activate(url: string): Promise<void> {
	const response = await fetch(
		`${url}/test/plugin-pages?active=${encodeURIComponent("builtin:people,builtin:attendance")}`,
	);
	expect(response.status).toBe(200);
}

async function append(url: string, text: string): Promise<void> {
	const response = await fetch(
		`${url}/test/collab?${new URLSearchParams({ op: "append", protocol: protocolId, key: "source", at: "end", text })}`,
	);
	expect(response.status).toBe(200);
}

/** The attendance rows of the protocol, in list order. */
const rows = () =>
	database.sql`
		SELECT position, person_id, display_name
		FROM plugin_builtin_attendance.attendance
		WHERE protocol_id = ${protocolId}
		ORDER BY position`;

/** The people registry's entries with the guest's name. */
const guests = () =>
	database.sql`
		SELECT id FROM plugin_builtin_people.person WHERE display_name = ${GUEST}`;

it("rebuilds the rows once the id is assigned, and keeps one row and one guest across instances", async () => {
	await activate(a!.url);
	await until(async () => {
		const response = await fetch(`${b!.url}/test/plugin-pages`);
		const state = (await response.json()) as { active: string[] };
		return state.active.includes("builtin:attendance");
	});

	await append(a!.url, HEAD);
	// The guest has no id until the identity pass assigns one; the rows then show the guest once.
	await until(async () => (await rows()).length === 1);
	const [first] = await rows();
	expect(first!.display_name).toBe(GUEST);
	expect(first!.person_id).toMatch(/^P-\d+$/);
	expect(await guests()).toHaveLength(1);

	// Updates on both instances at once: each queues an index run; the rebuilds interleave, and the
	// last one reads the newest text.
	await Promise.all([
		append(a!.url, "\nFirst note.\n"),
		append(b!.url, "\nSecond note.\n"),
	]);
	await until(async () => {
		const text = await database.sql`
			SELECT count(*)::int AS n FROM plugin_builtin_attendance.attendance
			WHERE protocol_id = ${protocolId}`;
		return text[0]!.n === 1;
	});
	// Let the queued index runs drain, then check the final state again.
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	const after = await rows();
	expect(after).toEqual([
		{
			position: 0,
			person_id: first!.person_id,
			display_name: GUEST,
		},
	]);
	expect(await guests()).toHaveLength(1);
	// Other plugins hear of the guest once: the later runs found the same list.
	const told = () => database.sql`
		SELECT payload FROM event_outbox
		WHERE name = 'builtin:attendance/attendance.changed'`;
	await until(async () => (await told()).length > 0);
	expect((await told()).map((event) => event.payload)).toEqual([
		{ protocolId, personIds: [first!.person_id] },
	]);
});
