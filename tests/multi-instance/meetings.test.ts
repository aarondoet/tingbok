import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { announceMeetingType, startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * `builtin:meetings` on two instances: a draft with a meeting block is compiled on both at once. The compile
 * is serialised per protocol, so the block gets one number, the meeting is recorded once, and the planned
 * protocol it creates is created once, whichever instance runs the compile hook.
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

// raw-sql: a meeting type and a draft protocol of it, the parents of the meeting rows.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Meetings', 'MT') RETURNING id`;
await announceMeetingType([a!, b!], type!.id as string);
const typeId = type!.id as string;
const [protocol] = await database.sql`
	INSERT INTO protocol (slug, type_id, status, drafted_at)
	VALUES (${`mtg-${randomUUID().slice(0, 8)}-2999-01-01`}, ${typeId}, 'draft', now())
	RETURNING id`;
const protocolId = protocol!.id as string;

/**
 * Activates the meetings plugin on an instance (the test route's admin command). The people and attendance
 * plugins stay on: the route cannot disable people while attendance depends on it.
 */
async function activate(url: string): Promise<void> {
	const response = await fetch(
		`${url}/test/plugin-pages?active=${encodeURIComponent("builtin:people,builtin:attendance,builtin:meetings")}`,
	);
	expect(response.status).toBe(200);
}

/** Writes a meeting block's text into the protocol, as an editor's update does. */
async function append(url: string, text: string): Promise<void> {
	const response = await fetch(
		`${url}/test/collab?${new URLSearchParams({ op: "append", protocol: protocolId, key: "source", at: "end", text })}`,
	);
	expect(response.status).toBe(200);
}

/** Compiles the protocol on an instance; answers the compile's status. */
async function compile(url: string): Promise<string> {
	const response = await fetch(
		`${url}/test/meetings?${new URLSearchParams({ op: "compile", protocol: protocolId })}`,
	);
	expect(response.status).toBe(200);
	return ((await response.json()) as { status: string }).status;
}

/** The meeting rows of the protocol. */
const meetings = () =>
	database.sql`
		SELECT id, planned_protocol_id
		FROM plugin_builtin_meetings.meeting
		WHERE source_protocol_id = ${protocolId}`;

/** The planned protocols created for the protocol's meetings, by their origin keys. */
const planned = () =>
	database.sql`
		SELECT id, origin_key
		FROM protocol
		WHERE origin_key LIKE ${`builtin:meetings/meeting:%`}`;

it("compiles a meeting block once on two instances, and plans its protocol once", async () => {
	await activate(a!.url);
	await activate(b!.url);
	await until(async () => {
		const response = await fetch(`${b!.url}/test/plugin-pages`);
		const state = (await response.json()) as { active: string[] };
		return state.active.includes("builtin:meetings");
	});

	// Plan the next meeting at each compile of a draft, on the type.
	const patch = encodeURIComponent(JSON.stringify({ createAtCompile: true }));
	const set = await fetch(
		`${a!.url}/test/meetings?op=type-settings&type=${typeId}&patch=${patch}`,
	);
	expect(set.status).toBe(200);

	await append(
		a!.url,
		"\n```meeting\ndate: 2999-03-01 18:00\ntitle: Board\nlocation: Room 2\n```\n",
	);
	await until(async () => {
		const response = await fetch(
			`${a!.url}/test/collab?${new URLSearchParams({ op: "read", protocol: protocolId, key: "source" })}`,
		);
		const { text } = (await response.json()) as { text: string };
		return text.includes("2999-03-01");
	});

	// Both instances compile the draft at once.
	const statuses = await Promise.all([compile(a!.url), compile(b!.url)]);
	expect(
		statuses.every((status) => status === "compiled" || status === "skipped"),
	).toBe(true);

	// The compile hook runs through the outbox, on whichever instance delivers it.
	await until(async () => (await planned()).length === 1);
	await new Promise((resolve) => setTimeout(resolve, 2_000));

	const rows = await meetings();
	expect(rows).toHaveLength(1);
	expect(rows[0]!.planned_protocol_id).not.toBeNull();
	expect(await planned()).toEqual([
		{
			id: rows[0]!.planned_protocol_id,
			origin_key: `builtin:meetings/meeting:${rows[0]!.id as string}`,
		},
	]);
});
