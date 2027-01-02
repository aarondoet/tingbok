import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Awareness, encodeAwarenessUpdate } from "@y/protocols/awareness";
import { readSyncMessage } from "@y/protocols/sync";
import * as Y from "@y/y";
import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import { defaultOptions, startMockOidc } from "@tingbok/mock-oidc";
import { afterAll, expect, it } from "vitest";
import WebSocket from "ws";
import { SOURCE_TEXT } from "#lib/server/protocol-access/document.ts";
import {
	awarenessFrame,
	FRAME_ACK,
	FRAME_ERROR,
	FRAME_SYNC,
	step1Frame,
	updateFrame,
} from "#lib/server/collab/wire.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import {
	announceMeetingType,
	type Instance,
	startInstances,
	until,
} from "../multi-instance/harness.ts";
import { mockUser, PUBLIC_URL, signIn } from "../multi-instance/session.ts";

/*
 * The collaboration budget: ten people type in one document of 200 kB, spread over three instances, and
 * each keystroke reaches the editors on the other instances within 300 ms (95th percentile). Each types
 * five characters a second and moves the cursor, as in a lively meeting.
 *
 * Every client runs in this process, so sending and receiving share one clock.
 */
const EDITORS = 10;
const INSTANCES = 3;
const DOCUMENT_BYTES = 200_000;
const KEYSTROKE_MS = 200;
const AWARENESS_MS = 500;
const DURATION_MS = 60_000;
const BUDGET_MS = 300;
const METRICS_TOKEN = "load-test-metrics-token-0123456789";
const REMOTE = "remote";

const database = await useTestDatabase();
const mock = await startMockOidc(
	{
		...defaultOptions({}),
		keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
	},
	{ port: 0, host: "127.0.0.1" },
);
afterAll(() => mock.close());
mock.mock.options.issuer = mock.url;
const instances = await startInstances(INSTANCES, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
	METRICS_TOKEN,
	BUS_HEARTBEAT_INTERVAL_SECONDS: "1",
});

type Editor = {
	instance: number;
	socket: WebSocket;
	doc: Y.Doc;
	awareness: Awareness;
	/** When each update that is not acknowledged yet was sent, oldest first (acks come in order). */
	unacknowledged: number[];
	errors: string[];
};
const editors: Editor[] = [];
afterAll(() => {
	for (const { socket, awareness } of editors) {
		awareness.destroy();
		socket.terminate();
	}
});

/** Milliseconds from a keystroke to the other instances' editors, and to its acknowledgement. */
const fanOut: number[] = [];
const acknowledged: number[] = [];

/** A keystroke under way: its author's clock after it, and who has not seen it yet. */
type Keystroke = {
	client: number;
	clock: number;
	at: number;
	waiting: Set<Editor>;
};
const keystrokes = new Set<Keystroke>();

/** Notes which keystrokes `editor` has now received. */
function seen(editor: Editor): void {
	const now = performance.now();
	const vector = Y.decodeStateVector(Y.encodeStateVector(editor.doc));
	for (const keystroke of keystrokes) {
		if (!keystroke.waiting.has(editor)) continue;
		if ((vector.get(keystroke.client) ?? 0) < keystroke.clock) continue;
		keystroke.waiting.delete(editor);
		fanOut.push(now - keystroke.at);
		if (keystroke.waiting.size === 0) keystrokes.delete(keystroke);
	}
}

async function connect(
	at: number,
	protocolId: string,
	cookie: string,
): Promise<Editor> {
	const socket = new WebSocket(
		`${instances[at]!.url.replace(/^http/, "ws")}/collab/${protocolId}`,
		{ headers: { origin: PUBLIC_URL, cookie } },
	);
	const doc = new Y.Doc();
	const editor: Editor = {
		instance: at,
		socket,
		doc,
		awareness: new Awareness(doc),
		unacknowledged: [],
		errors: [],
	};
	editors.push(editor);
	doc.on("update", (update: Uint8Array, origin: unknown) => {
		if (origin === REMOTE) return;
		editor.unacknowledged.push(performance.now());
		socket.send(updateFrame(update));
	});
	socket.on("message", (data) => {
		const decoder = decoding.createDecoder(new Uint8Array(data as Buffer));
		const type = decoding.readVarUint(decoder);
		if (type === FRAME_SYNC) {
			const reply = encoding.createEncoder();
			encoding.writeVarUint(reply, FRAME_SYNC);
			readSyncMessage(decoder, reply, doc, REMOTE);
			if (encoding.length(reply) > 1) socket.send(encoding.toUint8Array(reply));
			seen(editor);
		} else if (type === FRAME_ACK) {
			const sent = editor.unacknowledged.shift();
			if (sent !== undefined) acknowledged.push(performance.now() - sent);
		} else if (type === FRAME_ERROR) {
			editor.errors.push(decoding.readVarString(decoder));
		}
	});
	await new Promise<void>((resolve, reject) => {
		socket.once("open", resolve);
		socket.once("error", reject);
	});
	socket.send(step1Frame(doc));
	return editor;
}

const sourceOf = ({ doc }: Editor) => doc.get(SOURCE_TEXT) as Y.Node;

/** Types one character at `position` and remembers it until every editor on another instance has it. */
function type(editor: Editor, position: number, character: string): void {
	const at = performance.now();
	editor.doc.transact(() => sourceOf(editor).insert(position, character));
	const client = editor.doc.clientID;
	keystrokes.add({
		client,
		clock: Y.decodeStateVector(Y.encodeStateVector(editor.doc)).get(client)!,
		at,
		waiting: new Set(
			editors.filter(({ instance }) => instance !== editor.instance),
		),
	});
}

/** One value of an instance's metrics. */
async function metric(instance: Instance, name: string): Promise<number> {
	const response = await fetch(`${instance.url}/metrics`, {
		headers: { authorization: `Bearer ${METRICS_TOKEN}` },
	});
	expect(response.status).toBe(200);
	const line = new RegExp(`^${name} (\\S+)$`, "m").exec(await response.text());
	return Number(line?.[1]);
}

/** How long the commit of a transaction that notifies takes: it waits for the database-wide NOTIFY lock. */
async function notifyCommit(): Promise<number> {
	const connection = await database.sql.reserve();
	try {
		await connection`BEGIN`;
		// raw-sql: a notification that nobody listens to; only its commit is measured.
		await connection`SELECT pg_notify('load_test_probe', '')`;
		const start = performance.now();
		await connection`COMMIT`;
		return performance.now() - start;
	} finally {
		connection.release();
	}
}

const percentile = (values: readonly number[], share: number) =>
	values.toSorted((a, b) => a - b)[
		Math.min(values.length - 1, Math.floor(values.length * share))
	]!;

it(`brings each keystroke to the other instances in under ${BUDGET_MS} ms (p95)`, async () => {
	// raw-sql: a meeting type and a planned protocol, the parents of the document.
	const [meetingType] = await database.sql`
		INSERT INTO meeting_type (name, short_name) VALUES ('Load', 'LT') RETURNING id`;
	const typeId = meetingType!.id as string;
	const [protocol] = await database.sql`
		INSERT INTO protocol (slug, type_id) VALUES ('load-2026-12-10', ${typeId}) RETURNING id`;
	const protocolId = protocol!.id as string;
	const granted = await fetch(
		`${instances[0]!.url}/test/access?${new URLSearchParams({ type: typeId, level: "editorial", groups: "editors" })}`,
	);
	expect(granted.status).toBe(200);
	await announceMeetingType(instances, typeId);

	const cookies: string[] = [];
	for (let index = 0; index < EDITORS; index++) {
		const id = `load-${index}`;
		mockUser(mock, id, {
			name: `Editor ${index}`,
			email: `${id}@example.org`,
			groups: ["editors"],
		});
		const on = instances[index % INSTANCES]!;
		const jar = await signIn(mock, id, on, on, `198.51.100.${index + 1}`);
		cookies.push(jar.header());
	}

	// The document: agenda items with paragraphs, written by the first editor.
	const first = await connect(0, protocolId, cookies[0]!);
	let text = "";
	for (let item = 1; text.length < DOCUMENT_BYTES; item++) {
		text += `## Item ${item}\n\n${"The board discussed the budget and the next steps. ".repeat(20)}\n\n`;
	}
	first.doc.transact(() => sourceOf(first).insert(0, text));
	await until(() => first.unacknowledged.length === 0);
	for (let index = 1; index < EDITORS; index++) {
		await connect(index % INSTANCES, protocolId, cookies[index]!);
	}
	await until(() =>
		editors.every((editor) => sourceOf(editor).length === text.length),
	);
	acknowledged.length = 0;

	const idleCommits: number[] = [];
	for (let count = 0; count < 50; count++) {
		idleCommits.push(await notifyCommit());
	}

	const roundTrips: number[] = [];
	const queueUsage: number[] = [];
	const commits: number[] = [];
	const end = performance.now() + DURATION_MS;
	const typing = editors.map(async (editor, index) => {
		// Everybody writes in a place of their own, and not all in the same moment.
		await sleep((index * KEYSTROKE_MS) / EDITORS);
		let written = 0;
		for (let next = performance.now(); next < end; next += KEYSTROKE_MS) {
			await sleep(Math.max(0, next - performance.now()));
			const own = Math.floor(
				(sourceOf(editor).length / EDITORS) * (index + 0.5),
			);
			type(editor, own, written++ % 6 === 5 ? " " : "x");
		}
	});
	const pointing = editors.map(async (editor, index) => {
		while (performance.now() < end) {
			editor.awareness.setLocalState({
				user: { name: `Editor ${index}` },
				cursor: Math.round(performance.now()),
			});
			editor.socket.send(
				awarenessFrame(
					encodeAwarenessUpdate(editor.awareness, [editor.doc.clientID]),
				),
			);
			await sleep(AWARENESS_MS);
		}
	});
	const watching = (async () => {
		while (performance.now() < end) {
			for (const instance of instances) {
				roundTrips.push(
					1000 *
						(await metric(
							instance,
							"tingbok_bus_heartbeat_round_trip_seconds",
						)),
				);
				queueUsage.push(await metric(instance, "tingbok_bus_queue_usage"));
			}
			commits.push(await notifyCommit());
			await sleep(250);
		}
	})();
	await Promise.all([...typing, ...pointing, watching]);

	// Nothing is lost, nobody was refused, and everybody has the same text.
	await until(() => keystrokes.size === 0);
	await until(() =>
		editors.every((editor) => editor.unacknowledged.length === 0),
	);
	expect(editors.flatMap(({ errors }) => errors)).toEqual([]);
	expect(
		new Set(editors.map((editor) => sourceOf(editor).toString())).size,
	).toBe(1);

	const row = (name: string, values: readonly number[]) =>
		`| ${name} | ${values.length} | ${[0.5, 0.95, 0.99, 1].map((share) => percentile(values, share).toFixed(1)).join(" | ")} |`;
	const report = [
		`### Collaboration: ${EDITORS} editors, ${INSTANCES} instances, ${DOCUMENT_BYTES / 1000} kB`,
		"",
		"| Milliseconds | Samples | p50 | p95 | p99 | Maximum |",
		"| --- | --- | --- | --- | --- | --- |",
		row("Keystroke to the other instances", fanOut),
		row("Keystroke to its acknowledgement", acknowledged),
		row("Commit with NOTIFY, before the load", idleCommits),
		row("Commit with NOTIFY, under load", commits),
		row("Bus heartbeat round trip", roundTrips),
		"",
		`Largest share of the notification queue in use: ${Math.max(...queueUsage)}`,
		"",
	].join("\n");
	console.log(report);
	if (process.env.GITHUB_STEP_SUMMARY) {
		appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
	}
	expect(roundTrips.every(Number.isFinite)).toBe(true);
	expect(queueUsage.every(Number.isFinite)).toBe(true);
	expect(percentile(fanOut, 0.95)).toBeLessThan(BUDGET_MS);
}, 300_000);
