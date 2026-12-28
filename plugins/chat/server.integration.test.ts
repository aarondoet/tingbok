import {
	definePlugin,
	HookAbort,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startChatService } from "../../tests/helpers/chat-service.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import {
	compile,
	issueNumber,
	minutesPlugins,
	writeText,
} from "../../tests/helpers/minutes.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import manifest from "./manifest.ts";
import {
	ATTEMPTS_MAX,
	KEEP_DAYS,
	pauseAfter,
	queueMessages,
	type QueueDeps,
	sendMessage,
} from "./queue.ts";
import { type Message } from "./schema.ts";
import server from "./server.ts";
import { CHANNELS_MAX, RULE_ACTION, type Subscription } from "./types.ts";

const ID = "tingbok:chat" as PluginId;
const MEETINGS = "builtin:meetings" as PluginId;
const NEIGHBOUR = "example:neighbour" as PluginId;
const ADMIN: ActorRef = { kind: "user", id: "admin" };
const MEMBER: ActorRef = { kind: "user", id: "member" };
const BASE = "https://t.example.org";

const { env } = await useTestDatabase();
useLocale("en");

const plugin: TestPlugin = {
	manifest,
	server: server as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};

const small = (
	id: PluginId,
	setup: (ctx: ServerContext) => unknown,
	more: object = {},
): TestPlugin => ({
	manifest: definePlugin({
		id,
		version: "0.12.0",
		apiVersion: ">=0.0.0",
		title: manifest.title,
		description: manifest.description,
		...more,
	}),
	server: { actions: {}, setup } as never,
});
const meetings = small(MEETINGS, () => ({}));

/** What the neighbour does with the messages it is asked about. */
let review: (message: { text: string }) => { text: string } | void = () =>
	undefined;
const neighbour = small(
	NEIGHBOUR,
	(ctx) => {
		ctx.hooks.before(
			"tingbok:chat/message.before-queue" as never,
			((message: { text: string }) => review(message)) as never,
		);
	},
	{ dependencies: { required: { [ID]: ">=0.0.0" } } },
);

for (const check of conformanceChecks({
	plugins: [...minutesPlugins, meetings, plugin],
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

const chat = await startChatService();
afterAll(() => chat.close());

const protocols: TestProtocol[] = [];
const host: TestHost = await createTestHost({
	plugins: [...minutesPlugins, meetings, plugin, neighbour],
	database: databaseFromEnv(env),
	baseUrl: BASE,
	protocols,
	types: [
		{ id: "board", name: "Board" },
		{ id: "club", name: "Club" },
	],
	// Only the administrator manages meeting types.
	permits: (actor, permission) =>
		permission !== "core:meeting-type.manage" || actor.id === "admin",
});
afterAll(() => host.close());

/** The time of the plugin: the first test starts at noon, and a test moves on from there. */
let now = Temporal.Instant.from("2027-01-05T12:00:00Z");
vi.spyOn(Temporal.Now, "instant").mockImplementation(() => now);
const later = (seconds: number) => (now = now.add({ seconds }));

async function call<T = Record<string, unknown>>(
	name: string,
	input: Record<string, unknown> = {},
	actor: ActorRef = ADMIN,
): Promise<T> {
	return (await host.as(actor, () =>
		host.db(ID).transaction(async (tx) =>
			host.action(ID, name)!.def.handler(input as never, {
				db: tx,
				actor: actor as never,
			}),
		),
	)) as T;
}
const messages = async () =>
	(await host.admin`
		SELECT id, occasion_key AS "occasionKey", channel_id AS "channelId", occasion, state, body, attempts,
			due_at AS "dueAt", last_error AS "lastError", created_at AS "createdAt"
		FROM plugin_tingbok_chat.message ORDER BY created_at, occasion`) as unknown as Message[];

let seenJobs = 0;
/** Runs the jobs queued since the last time, and those they queue in turn. A message that is not due yet stays. */
async function work() {
	for (;;) {
		const due = host.enqueued
			.slice(seenJobs)
			.filter(({ name }) => name === `${ID}/send`);
		seenJobs = host.enqueued.length;
		if (due.length === 0) return;
		for (const { payload } of due) await host.runJob(ID, "send", payload);
	}
}
const texts = () => chat.posted.map(({ body }) => body["text"] as string);

type ChannelForm = {
	id?: string;
	name: string;
	kind: "slack" | "apprise";
	address: string;
	tag: string;
	locale: string;
};
const FORM: ChannelForm = {
	name: "General",
	kind: "slack",
	address: `${chat.url}/hook`,
	tag: "",
	locale: "en",
};
const idOf = async (name: string) =>
	(
		await call<{ channels: { id: string; name: string }[] }>("channels")
	).channels.find((channel) => channel.name === name)!.id;
async function channelNamed(name: string, form: Partial<ChannelForm> = {}) {
	expect(await call("saveChannel", { ...FORM, ...form, name })).toEqual({});
	return idOf(name);
}
const subscribe = (channels: Subscription[], typeId = "board") =>
	call<{ saved: boolean }>("saveTypeSettings", { typeId, channels });

let made = 0;
/** A protocol of the board, held today unless a date is given. */
function protocolOf(source = "", more: Partial<TestProtocol> = {}) {
	made += 1;
	const protocol: TestProtocol = {
		id: `p-${made}`,
		slug: `bd-${made}`,
		typeId: "board",
		date: "2027-01-05",
		status: "draft",
		publicText: "",
		internalText: "",
		...more,
	};
	writeText(protocol, source);
	protocols.push(protocol);
	return protocol;
}

/** Fires a hook point of the app and delivers it. */
async function fire(point: string, payload: Record<string, unknown>) {
	await host
		.db(ID)
		.transaction((tx) =>
			host.hooks.run(point as never, payload as never, { tx } as never),
		);
	await host.deliverEvents();
}
const publish = ({ id, typeId }: TestProtocol) =>
	fire("protocol.publish", { protocolId: id, typeId });

/** Delivers an event of another plugin. */
async function report(name: string, payload: Record<string, unknown>) {
	const schema = `plugin_${name.split("/")[0]!.replace(":", "_")}`;
	await host.admin`INSERT INTO ${host.admin(schema)}._outbox (name, payload) VALUES (${name}, ${host.admin.json(payload as never)})`;
	await host.deliverEvents();
}

beforeEach(async () => {
	await work();
	await host.admin`DELETE FROM plugin_tingbok_chat.channel`;
	for (const typeId of ["board", "club"]) await subscribe([], typeId);
	chat.posted.length = 0;
	chat.answers.length = 0;
	review = () => undefined;
	later(1);
});

describe("the channels", () => {
	it("keep their address to themselves", async () => {
		const id = await channelNamed("Team", {
			kind: "apprise",
			address: `${chat.url}/notify/secret-key`,
			tag: "board",
			locale: "de",
		});
		const found = await call("channels");
		expect(found).toEqual({
			channels: [
				{ id, name: "Team", kind: "apprise", tag: "board", locale: "de" },
			],
			languages: ["en", "de"],
		});
		const [row] =
			await host.admin`SELECT address FROM plugin_tingbok_chat.channel`;
		expect(row!["address"]).not.toContain("secret-key");
		const audits =
			await host.admin`SELECT action, subject, data FROM plugin_tingbok_chat._audit`;
		expect(audits.at(-1)).toMatchObject({
			action: "channel.created",
			subject: id,
			data: { name: "Team", kind: "apprise", newAddress: true },
		});
		expect(JSON.stringify(audits)).not.toContain("secret-key");
	});

	it("keep the stored address until another one is given, or another service", async () => {
		const id = await channelNamed("Team");
		const save = (form: Partial<ChannelForm>) =>
			call("saveChannel", { ...FORM, id, name: "Team", address: "", ...form });
		// The tag belongs to an Apprise API.
		expect(await save({ name: "Crew", locale: "de", tag: "x" })).toEqual({});
		expect(await call("channels")).toMatchObject({
			channels: [{ id, name: "Crew", tag: "", locale: "de" }],
		});
		expect(await save({ kind: "apprise" })).toEqual({ problem: "address" });
		await call("testChannel", { id });
		later(5);
		await work();
		expect(chat.posted.map(({ path }) => path)).toEqual(["/hook"]);

		expect(await save({ address: `${chat.url}/other` })).toEqual({});
		await call("testChannel", { id });
		later(5);
		await work();
		expect(chat.posted.map(({ path }) => path)).toEqual(["/hook", "/other"]);
	});

	it("are refused with a reason", async () => {
		const id = await channelNamed("Team");
		const problem = async (form: Partial<ChannelForm>) =>
			(await call("saveChannel", { ...FORM, ...form }))["problem"];
		expect(await problem({ name: "" })).toBe("name");
		expect(await problem({ name: "Team" })).toBe("name-taken");
		expect(await problem({ address: "" })).toBe("address");
		expect(await problem({ address: "mailto:a@example.org" })).toBe("address");
		expect(await problem({ locale: "fr" })).toBe("locale");
		expect(await problem({ id: "nope" })).toBe("gone");

		await host.admin`INSERT INTO plugin_tingbok_chat.channel
			SELECT 'c' || n, 'c' || n, 'slack', 'x', '', 'en' FROM generate_series(2, ${CHANNELS_MAX}::int) n`;
		expect(await problem({})).toBe("too-many");
		// A stored one can still be changed.
		expect(await problem({ id, name: "Team" })).toBeUndefined();
	});

	it("go with their messages", async () => {
		const id = await channelNamed("Team");
		await call("testChannel", { id });
		expect(await messages()).toHaveLength(1);
		expect(await call("removeChannel", { id })).toEqual({ removed: true });
		expect(await call("removeChannel", { id })).toEqual({ removed: false });
		expect(await call("testChannel", { id })).toEqual({ queued: false });
		expect(await messages()).toHaveLength(0);
		later(5);
		await work();
		expect(chat.posted).toEqual([]);
	});

	it("are offered by name to those who manage a meeting type, and to nobody else", async () => {
		const id = await channelNamed("Team");
		expect(await call("choices")).toEqual([{ id, name: "Team" }]);
		expect(await call("choices", {}, MEMBER)).toEqual([]);
	});
});

describe("the channels of a meeting type", () => {
	it("are stored with what to announce, and forget a channel that was removed", async () => {
		const [a, b] = [await channelNamed("A"), await channelNamed("B")];
		const chosen: Subscription[] = [
			{ channel: a, events: ["published", "approved"] },
			{ channel: b, events: ["motion-decided"] },
		];
		expect(await subscribe(chosen)).toEqual({ saved: true });
		expect(await call("typeSettings", { typeId: "board" })).toEqual({
			choices: [
				{ id: a, name: "A" },
				{ id: b, name: "B" },
			],
			events: ["published", "approved", "motion-decided", "todo-assigned"],
			channels: chosen,
		});
		await call("removeChannel", { id: a });
		expect(await call("typeSettings", { typeId: "board" })).toMatchObject({
			channels: [chosen[1]],
		});
		expect(await subscribe(chosen)).toEqual({ saved: false });
		// Without anything to announce there is nothing to store.
		expect(await subscribe([{ channel: b, events: [] }])).toEqual({
			saved: true,
		});
		expect(await call("typeSettings", { typeId: "board" })).toMatchObject({
			channels: [],
		});
		expect(await subscribe([chosen[1]!, chosen[1]!])).toEqual({ saved: false });
	});

	it("offer only what the plugins that run report", async () => {
		const bare = await createTestHost({
			plugins: [plugin],
			database: databaseFromEnv(env),
			protocols,
			types: [{ id: "board", name: "Board" }],
		});
		try {
			const answer = await bare.db(ID).transaction(async (tx) =>
				bare
					.action(ID, "typeSettings")!
					.def.handler({ typeId: "board" } as never, {
						db: tx,
						actor: ADMIN as never,
					}),
			);
			expect(answer).toMatchObject({ events: ["published"] });
		} finally {
			await bare.close();
		}
	});
});

describe("what is announced", () => {
	it("is a publication, once for each channel and also when it is delivered again", async () => {
		const [a, b] = [
			await channelNamed("A"),
			await channelNamed("B", {
				kind: "apprise",
				address: `${chat.url}/notify/key`,
				tag: "team",
				locale: "de",
			}),
		];
		await subscribe([
			{ channel: a, events: ["published"] },
			{ channel: b, events: ["published"] },
		]);
		const protocol = protocolOf();
		await publish(protocol);
		await work();
		expect(chat.posted).toHaveLength(2);
		expect(chat.posted).toContainEqual({
			path: "/hook",
			body: {
				text: `Board, January 5, 2027: The protocol has been published.\n${BASE}/protocols/${protocol.slug}`,
			},
		});
		expect(chat.posted).toContainEqual({
			path: "/notify/key",
			body: {
				body: `Board, 5. Januar 2027: Das Protokoll wurde veröffentlicht.\n${BASE}/protocols/${protocol.slug}`,
				type: "info",
				format: "text",
				tag: "team",
			},
		});
		const stored = await messages();
		expect(stored).toHaveLength(2);
		// The text goes once it is sent.
		expect(stored[0]).toMatchObject({ state: "sent", body: null, attempts: 1 });

		// A new publication is a new occasion; one of another meeting type is not ours.
		await publish(protocol);
		await publish(protocolOf("", { typeId: "club" }));
		await work();
		expect(chat.posted).toHaveLength(4);
	});

	it("is an approval, but not its end", async () => {
		await subscribe([
			{ channel: await channelNamed("A"), events: ["approved"] },
		]);
		const { id } = protocolOf();
		for (const state of ["approved", "stale", "unapproved", "circulation"]) {
			await report("builtin:meetings/protocol.approval-changed", {
				protocolId: id,
				state,
			});
		}
		await work();
		expect(texts().map((text) => text.split("\n")[0])).toEqual([
			"Board, January 5, 2027: The protocol has been approved.",
			"Board, January 5, 2027: The protocol has been approved.",
		]);
	});

	it("is a decision and an assignment of a draft, at once and without names", async () => {
		await subscribe([
			{
				channel: await channelNamed("A"),
				events: ["motion-decided", "todo-assigned"],
			},
		]);
		const protocol = protocolOf();
		const motion = await issueNumber(host, "M", protocol.id);
		const todo = await issueNumber(host, "T", protocol.id);
		const write = (status: string, assignees: string) =>
			writeText(
				protocol,
				[
					"## Hall",
					"",
					"```motion",
					"---",
					`id: ${motion}`,
					status,
					"---",
					"Buy ten chairs from @anna",
					"```",
					"",
					`- [ ] Ask @ben for offers {#${todo} assignees=${assignees}}`,
				].join("\n"),
			);
		write("tags: [hall]", "anna");
		await compile(host, protocol);
		await work();
		expect(texts()).toEqual([
			`Board, January 5, 2027: Todo ${todo} “Ask … for offers” has been assigned.\n${BASE}/protocols/${protocol.slug}`,
		]);

		write("status: accepted", "anna");
		await compile(host, protocol);
		await work();
		expect(texts()).toHaveLength(2);
		expect(texts()[1]).toBe(
			`Board, January 5, 2027: Motion ${motion} “Buy ten chairs from …” was accepted.\n${BASE}/protocols/${protocol.slug}`,
		);

		// Compiling the same text again reports nothing.
		await compile(host, protocol);
		await work();
		expect(texts()).toHaveLength(2);
	});

	it("never comes from internal parts", async () => {
		await subscribe([
			{
				channel: await channelNamed("A"),
				events: ["published", "motion-decided", "todo-assigned"],
			},
		]);
		const protocol = protocolOf();
		const motion = await issueNumber(host, "M", protocol.id);
		const todos = [
			await issueNumber(host, "T", protocol.id),
			await issueNumber(host, "T", protocol.id),
		];
		writeText(
			protocol,
			[
				"## Staff {internal}",
				"",
				"```motion",
				"---",
				`id: ${motion}`,
				"status: accepted",
				"---",
				"SECRET dismissal",
				"```",
				"",
				`- [ ] SECRET letter {#${todos[0]} assignees=anna}`,
				"",
				"## Hall",
				"",
				`- [ ] SECRET call {internal #${todos[1]} assignees=anna}`,
			].join("\n"),
		);
		await compile(host, protocol);
		const reported =
			await host.admin`SELECT name FROM plugin_builtin_todos._outbox WHERE payload->>'todoId' = ANY(${todos}) AND name LIKE '%assigned'`;
		expect(reported).toHaveLength(2);
		await publish(protocol);
		await work();
		expect(texts()).toHaveLength(1);
		expect(JSON.stringify([texts(), await messages()])).not.toMatch(
			new RegExp(["SECRET", motion, ...todos].join("|")),
		);
	});

	it("is no todo that somebody was taken off, and nothing of a plugin that is off", async () => {
		await subscribe([
			{
				channel: await channelNamed("A"),
				events: ["motion-decided", "todo-assigned"],
			},
		]);
		await report("builtin:todos/todo.assigned", {
			todoId: "T-1",
			added: [],
			removed: ["anna"],
		});
		await report("builtin:motions/motion.decided", {
			motionId: "M-99999",
			status: "accepted",
		});
		expect(await messages()).toEqual([]);
	});
});

describe("a rule", () => {
	const run = (config: object, more: object = {}) =>
		fire("rule.action", {
			ruleRunId: `run-${made}`,
			ruleId: "rule",
			actionId: RULE_ACTION,
			protocolId: `p-${made}`,
			typeId: "board",
			config,
			...more,
		});

	it("posts a reminder or its own text, once for each run", async () => {
		const channel = await channelNamed("A");
		const { slug } = protocolOf("", {
			date: "2027-01-08T18:30",
			status: "planned",
		});
		await run({ channel });
		await run({ channel });
		await run(
			{ channel, text: "The agenda is fixed." },
			{ ruleRunId: "another" },
		);
		await run({ channel }, { actionId: "builtin:mail/invitation" });
		await run({ channel: "removed" }, { ruleRunId: "third" });
		await work();
		const link = `${BASE}/protocols/${slug}`;
		expect(texts().sort()).toEqual([
			`Board, January 8, 2027 at 6:30 PM: The agenda is fixed.\n${link}`,
			`Reminder: Board, January 8, 2027 at 6:30 PM\n${link}`,
		]);
	});

	it("shows beforehand what it would post", async () => {
		const channel = await channelNamed("Team", { locale: "de" });
		const { id, slug } = protocolOf();
		const preview = (input: object) =>
			call("previewRule", {
				typeId: "board",
				protocolId: id,
				locale: "en",
				config: { channel, text: "Bis gleich!" },
				...input,
			});
		expect(await preview({})).toEqual({
			title: "Message to “Team”",
			text: `Board, 5. Januar 2027: Bis gleich!\n${BASE}/protocols/${slug}`,
		});
		const noChannel = {
			notice: expect.stringContaining("Choose a channel first"),
		};
		expect(await preview({ config: {} })).toEqual(noChannel);
		expect(await preview({ config: { channel: "removed" } })).toEqual(
			noChannel,
		);
		const noProtocol = {
			notice: "This protocol is not one of the meeting type.",
		};
		expect(await preview({ typeId: "club" })).toEqual(noProtocol);
		expect(await preview({ protocolId: "nope" })).toEqual(noProtocol);
		expect(chat.posted).toEqual([]);
	});
});

describe("another plugin", () => {
	beforeEach(async () => {
		await subscribe([
			{ channel: await channelNamed("A"), events: ["published"] },
		]);
	});

	it("changes a message or keeps it back", async () => {
		review = ({ text }) => ({ text: `[board] ${text}` });
		await publish(protocolOf());
		review = () => {
			throw new HookAbort(manifest.title);
		};
		await publish(protocolOf());
		await work();
		expect(texts()).toEqual([expect.stringMatching(/^\[board\] Board,/)]);
		expect((await messages()).map(({ state, body }) => [state, body])).toEqual(
			expect.arrayContaining([
				["sent", null],
				["refused", null],
			]),
		);
	});

	it("that fails holds nothing back for good: the event is delivered again", async () => {
		review = () => {
			throw new Error("broken");
		};
		await expect(publish(protocolOf())).rejects.toThrow("broken");
		expect(await messages()).toEqual([]);
		review = () => undefined;
		await host.deliverEvents();
		await work();
		expect(texts()).toHaveLength(1);
	});
});

describe("sending", () => {
	const only = async () => (await messages())[0]!;

	it("tries again with growing pauses, and gives up after the ninth attempt", async () => {
		expect(
			Array.from({ length: ATTEMPTS_MAX - 1 }, (_, n) => pauseAfter(n + 1)),
		).toEqual([30, 60, 120, 240, 480, 960, 1920, 3600]);
		const id = await channelNamed("A");
		await call("testChannel", { id });
		later(5);
		for (let attempt = 1; attempt <= ATTEMPTS_MAX; attempt += 1) {
			chat.answers.push({ status: 500 });
			await host.runJob(ID, "send", { id: (await only()).id });
			expect(await only()).toMatchObject({
				state: attempt === ATTEMPTS_MAX ? "failed" : "queued",
				attempts: attempt,
				lastError: "status-500",
			});
			// Before its time, nothing happens.
			later(pauseAfter(attempt) - 1);
			await host.runJob(ID, "send", { id: (await only()).id });
			expect(chat.posted).toHaveLength(attempt);
			later(1);
		}
		expect(await call("messages")).toEqual([
			{
				id: (await only()).id,
				channel: "A",
				occasion: "test",
				state: "failed",
				attempts: ATTEMPTS_MAX,
				lastError: "status-500",
				createdAt: expect.any(String),
			},
		]);

		// An administrator sends it once more, with its text.
		const message = await only();
		expect(await call("sendAgain", { id: message.id })).toEqual({
			queued: true,
		});
		later(5);
		await host.runJob(ID, "send", { id: message.id });
		expect(await only()).toMatchObject({ state: "sent", lastError: null });
		expect(texts().at(-1)).toMatch(/^This is a test message from Tingbok/);
		expect(await call("sendAgain", { id: message.id })).toEqual({
			queued: false,
		});
	});

	it("waits as long as the service asks, at most an hour", async () => {
		expect(pauseAfter(1, 90.5)).toBe(91);
		expect(pauseAfter(1, 5)).toBe(30);
		expect(pauseAfter(1, 86_400)).toBe(3600);
		await call("testChannel", { id: await channelNamed("A") });
		chat.answers.push({ status: 429, headers: { "retry-after": "300" } });
		later(5);
		const { id } = await only();
		await host.runJob(ID, "send", { id });
		expect((await only()).dueAt).toBe(
			now.add({ seconds: 300 }).toString({ smallestUnit: "millisecond" }),
		);
	});

	it("starts one attempt when two instances take the same message", async () => {
		await call("testChannel", { id: await channelNamed("A") });
		later(5);
		const { id } = await only();
		await Promise.all([1, 2, 3].map(() => host.runJob(ID, "send", { id })));
		expect(chat.posted).toHaveLength(1);
		expect(await only()).toMatchObject({ state: "sent", attempts: 1 });
	});

	it("goes on when an instance stops in the middle of an attempt", async () => {
		await call("testChannel", { id: await channelNamed("A") });
		later(5);
		const { id } = await only();
		const jobs: Temporal.Instant[] = [];
		const deps = (fetch: () => Promise<Response>): QueueDeps => ({
			db: host.db(ID),
			now: () => now,
			newId: () => "unused",
			http: { fetch },
			open: () => ({ kind: "slack", address: "https://x", tag: "" }),
			enqueue: async (_id, at) => void jobs.push(at),
			review: async ({ text }) => text,
		});
		// The attempt never comes back.
		void sendMessage(
			deps(() => new Promise(() => undefined)),
			id,
		);
		await vi.waitFor(() => expect(jobs).toHaveLength(1));
		const sent = vi.fn(async () => new Response("ok"));
		await sendMessage(deps(sent), id);
		expect(sent).not.toHaveBeenCalled();
		now = jobs[0]!;
		await sendMessage(deps(sent), id);
		expect(sent).toHaveBeenCalledOnce();
		expect(await only()).toMatchObject({ state: "sent", attempts: 2 });
	});

	it("queues the job of a message again when the first delivery did not get to it", async () => {
		const channelId = await channelNamed("A");
		const enqueue = vi.fn<QueueDeps["enqueue"]>();
		let count = 0;
		const deps: QueueDeps = {
			db: host.db(ID),
			now: () => now,
			newId: () => `m-${(count += 1)}`,
			http: { fetch: async () => new Response("ok") },
			open: () => ({ kind: "slack", address: "https://x", tag: "" }),
			enqueue,
			review: async ({ text }) => text,
		};
		const entry = {
			channelId,
			occasion: "published",
			locale: "en",
			text: "x",
		} as const;
		enqueue.mockRejectedValueOnce(new Error("no queue"));
		await expect(queueMessages(deps, "k", [entry])).rejects.toThrow("no queue");
		await queueMessages(deps, "k", [entry]);
		expect(enqueue).toHaveBeenLastCalledWith("m-1", now);
		expect(await messages()).toHaveLength(1);
	});

	it("keeps the log for a while and removes what is older", async () => {
		await call("testChannel", { id: await channelNamed("A") });
		const cleanUp = host.enqueued.filter(
			({ name }) => name === `${ID}/clean-up`,
		);
		expect(cleanUp.at(-1)!.key).toBe("clean-up:2027-01-05");
		later(KEEP_DAYS * 86_400);
		await host.runJob(ID, "clean-up");
		expect(await messages()).toHaveLength(1);
		later(1);
		await host.runJob(ID, "clean-up");
		expect(await messages()).toHaveLength(0);
	});
});
