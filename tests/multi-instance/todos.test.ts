import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { announceMeetingType, startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * `builtin:todos` on two instances: two drafts are compiled at once, one on each, and the first of them on both.
 * Every task line gets its own number from the database's sequence, and each todo is projected once, whichever
 * instance runs the compile hook. Then one todo is changed on both at once, outside of its protocol.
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

// raw-sql: a meeting type and two draft protocols of it.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Todos', 'TD') RETURNING id`;
await announceMeetingType([a!, b!], type!.id as string);
const draft = async (): Promise<string> => {
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at)
		VALUES (${`td-${randomUUID().slice(0, 8)}-2999-01-01`}, ${type!.id as string}, 'draft', now())
		RETURNING id`;
	return protocol!.id as string;
};
const protocolIds = [await draft(), await draft()] as const;
const LINES = 10;

async function activate(url: string): Promise<void> {
	const response = await fetch(
		`${url}/test/plugin-pages?active=${encodeURIComponent("builtin:people,builtin:attendance,builtin:todos")}`,
	);
	expect(response.status).toBe(200);
}

const collab = (url: string, params: Record<string, string>) =>
	fetch(`${url}/test/collab?${new URLSearchParams(params)}`);

async function write(url: string, protocolId: string): Promise<void> {
	const text = `\n## Work\n\n${Array.from({ length: LINES }, (_, i) => `- [ ] Task ${i}`).join("\n")}\n`;
	const response = await collab(url, {
		op: "append",
		protocol: protocolId,
		key: "source",
		at: "end",
		text,
	});
	expect(response.status).toBe(200);
}

/** The compile any plugin's text goes through (the route sits with the meetings tests). */
async function compile(url: string, protocolId: string): Promise<void> {
	const response = await fetch(
		`${url}/test/meetings?${new URLSearchParams({ op: "compile", protocol: protocolId })}`,
	);
	expect(response.status).toBe(200);
}

const todos = () =>
	database.sql`
		SELECT id, origin_protocol_id FROM plugin_builtin_todos.todo`;

it("numbers and projects the task lines of concurrent compiles once each", async () => {
	await activate(a!.url);
	await activate(b!.url);
	await until(async () => {
		const response = await fetch(`${b!.url}/test/plugin-pages`);
		const state = (await response.json()) as { active: string[] };
		return state.active.includes("builtin:todos");
	});
	await write(a!.url, protocolIds[0]);
	await write(b!.url, protocolIds[1]);
	for (const [index, url] of [a!.url, b!.url].entries()) {
		await until(async () => {
			const response = await collab(url, {
				op: "read",
				protocol: protocolIds[index]!,
				key: "source",
			});
			const { text } = (await response.json()) as { text: string };
			return text.includes(`Task ${LINES - 1}`);
		});
	}

	await Promise.all([
		compile(a!.url, protocolIds[0]),
		compile(b!.url, protocolIds[1]),
		compile(b!.url, protocolIds[0]),
	]);

	// The compile hook runs through the outbox, on whichever instance delivers it.
	await until(async () => (await todos()).length === 2 * LINES);
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	const rows = await todos();
	expect(new Set(rows.map((row) => row.id as string)).size).toBe(2 * LINES);
	for (const protocolId of protocolIds) {
		expect(
			rows.filter((row) => row.origin_protocol_id === protocolId),
		).toHaveLength(LINES);
	}
});

it("keeps every change of a todo that both instances change at once", async () => {
	const [row] = await todos();
	const id = row!.id as string;
	const change = async (url: string, values: Record<string, unknown>) => {
		const response = await fetch(
			`${url}/test/meetings?${new URLSearchParams({
				op: "action",
				plugin: "builtin:todos",
				name: "change",
				input: JSON.stringify({ id, change: values }),
			})}`,
		);
		expect(response.status).toBe(200);
	};
	const rounds = 6;
	for (let round = 1; round <= rounds; round++) {
		await Promise.all([
			change(a!.url, { status: round % 2 === 0 ? "open" : "resolved" }),
			change(b!.url, { due: `2999-02-0${round}` }),
		]);
	}
	const [stored] = await database.sql`
		SELECT status, due FROM plugin_builtin_todos.todo WHERE id = ${id}`;
	expect({ ...stored }).toEqual({ status: "open", due: `2999-02-0${rounds}` });
	const [changes] = await database.sql`
		SELECT count(*)::int AS count FROM plugin_builtin_todos.todo_change WHERE todo_id = ${id}`;
	expect(changes!.count).toBe(2 * rounds);
});
