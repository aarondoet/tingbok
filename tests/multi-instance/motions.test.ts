import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { useTestDatabase } from "../helpers/postgres.ts";
import { announceMeetingType, startInstances, until } from "./harness.ts";
import { PUBLIC_URL } from "./session.ts";

/*
 * `builtin:motions` on two instances: a draft with a motion of a category that applies itself is compiled on
 * both at once. The outcome is written into the text once, the motion gets one number and is projected once.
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

const categories = [
	{
		key: "auto",
		label: "Automatic",
		rule: {
			basis: "cast",
			threshold: { num: 1, den: 2, strict: true },
			abstentions: "ignore",
		},
		autoApply: true,
	},
];
// raw-sql: the plugin's global settings, a meeting type and a draft protocol of it.
await database.sql`
	INSERT INTO plugin_setting (plugin_id, scope, value)
	VALUES ('builtin:motions', 'global', ${database.sql.json({ categories })})`;
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Motions', 'MO') RETURNING id`;
await announceMeetingType([a!, b!], type!.id as string);
const [protocol] = await database.sql`
	INSERT INTO protocol (slug, type_id, status, drafted_at)
	VALUES (${`mo-${randomUUID().slice(0, 8)}-2999-01-01`}, ${type!.id as string}, 'draft', now())
	RETURNING id`;
const protocolId = protocol!.id as string;

async function activate(url: string): Promise<void> {
	const response = await fetch(
		`${url}/test/plugin-pages?active=${encodeURIComponent("builtin:people,builtin:attendance,builtin:motions")}`,
	);
	expect(response.status).toBe(200);
}

const collab = (url: string, params: Record<string, string>) =>
	fetch(`${url}/test/collab?${new URLSearchParams(params)}`);

const read = async (url: string): Promise<string> => {
	const response = await collab(url, {
		op: "read",
		protocol: protocolId,
		key: "source",
	});
	return ((await response.json()) as { text: string }).text;
};

/** The compile any plugin's text goes through (the route sits with the meetings tests). */
async function compile(url: string): Promise<void> {
	const response = await fetch(
		`${url}/test/meetings?${new URLSearchParams({ op: "compile", protocol: protocolId })}`,
	);
	expect(response.status).toBe(200);
}

it("writes an automatic outcome and numbers its motion once across instances", async () => {
	await activate(a!.url);
	await activate(b!.url);
	await until(async () => {
		const response = await fetch(`${b!.url}/test/plugin-pages`);
		const state = (await response.json()) as { active: string[] };
		return state.active.includes("builtin:motions");
	});
	const appended = await collab(a!.url, {
		op: "append",
		protocol: protocolId,
		key: "source",
		at: "end",
		text: "\n## Vote\n\n```motion\n---\nvotes: 2/1/0\ncategory: auto\n---\nBuy a shed\n```\n",
	});
	expect(appended.status).toBe(200);
	await until(async () => (await read(b!.url)).includes("Buy a shed"));

	await Promise.all([compile(a!.url), compile(b!.url), compile(a!.url)]);

	const motions = () =>
		database.sql`SELECT id, status FROM plugin_builtin_motions.motion`;
	// The projection runs through the outbox, on whichever instance delivers it.
	await until(async () => (await motions()).length === 1);
	await new Promise((resolve) => setTimeout(resolve, 2_000));
	expect((await motions()).map((row) => row.status)).toEqual(["accepted"]);
	const text = await read(a!.url);
	expect(text.match(/status: accepted/g)).toHaveLength(1);
	expect(text.match(/id: M-/g)).toHaveLength(1);
});
