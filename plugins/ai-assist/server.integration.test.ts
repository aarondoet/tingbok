import type { PluginId, ServerContext } from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	datasetChecks,
	FakeClock,
	type TestHost,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as v from "valibot";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startAiService } from "../../tests/helpers/ai-service.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { writeText } from "../../tests/helpers/minutes.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import { declared } from "./actions.ts";
import { partsWithAudio } from "./audio.ts";
import { uncheckedRule } from "./block.ts";
import manifest from "./manifest.ts";
import { PIECE_ROUTE, piecePath } from "./paths.ts";
import type { Task } from "./schema.ts";
import server from "./server.ts";
import { ATTEMPTS_MAX, pauseAfter } from "./tasks.ts";
import {
	KEEP_DAYS,
	PART_SECONDS,
	PARTS_MAX,
	PIECE_BYTES,
	RECORDINGS_MAX,
	SERVICES_MAX,
} from "./types.ts";
import { createWork } from "./work.ts";

const ID = "tingbok:ai-assist" as PluginId;
const user = (id: string): ActorRef => ({ kind: "user", id });
const ADMIN = user("admin");
const EDITOR = user("editor");

const { env } = await useTestDatabase();
useLocale("en");

const ai = await startAiService();
afterAll(() => ai.close());

/** The context of each host, in the order in which they started. */
const contexts: ServerContext[] = [];
const plugin: TestPlugin = {
	manifest,
	server: {
		...server,
		setup: (ctx: ServerContext) => {
			contexts.push(ctx);
			return server.setup(ctx as never);
		},
	} as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};

for (const check of conformanceChecks({
	plugins: [plugin],
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

const START = "2027-01-05T18:00:00Z";
const clock = new FakeClock(START);
vi.spyOn(Temporal.Now, "instant").mockImplementation(() => clock.now());

const protocols: TestProtocol[] = [];
const options = {
	plugins: [plugin],
	database: databaseFromEnv(env),
	clock,
	protocols,
	protocolAccess: {
		internal: ["admin", "editor"],
		edit: ["admin", "editor"],
	},
	types: [
		{ id: "board", name: "Board" },
		{ id: "club", name: "Club" },
	],
};
const host: TestHost = await createTestHost(options as never);
afterAll(() => host.close());
const { storage, protocols: reader } = contexts.at(-1)!;

// -- Doing things --------------------------------------------------------------------------------------------

type Answers = {
	[N in keyof typeof declared]: v.InferOutput<(typeof declared)[N]["output"]>;
};
/** Calls an action as the app does: its input and its answer have to fit the schemas. */
async function call<N extends keyof typeof declared>(
	actor: ActorRef,
	name: N,
	input: Record<string, unknown> = {},
	on = host,
): Promise<Answers[N]> {
	const answer = await on.as(actor, () =>
		on.db(ID).transaction(async (db) =>
			on
				.action(ID, name)!
				.def.handler(v.parse(declared[name].input, input) as never, {
					db,
					actor: actor as never,
				}),
		),
	);
	return v.parse(declared[name].output, answer) as Answers[N];
}

const tasks = async () =>
	(await host.admin`
		SELECT id, kind, step, is_failed AS "isFailed", attempts, claims, due_at AS "dueAt", last_error AS "lastError"
		FROM "plugin_tingbok_ai-assist".task ORDER BY id`) as unknown as Task[];
const audits = async () =>
	(await host.admin`
		SELECT action, subject, data FROM "plugin_tingbok_ai-assist"._audit ORDER BY id`) as unknown as {
		action: string;
		subject: string;
		data: Record<string, unknown>;
	}[];

let seenJobs = 0;
/** Works on everything that is due, and on what follows from it. */
async function work() {
	// The jobs of an action start a second after it.
	clock.advance({ seconds: 1 });
	for (;;) {
		const due = host.enqueued
			.slice(seenJobs)
			.filter(({ name }) => name === `${ID}/hear` || name === `${ID}/write`);
		seenJobs = host.enqueued.length;
		if (due.length === 0) return;
		for (const { name, payload } of due) {
			await host.runJob(ID, name.slice(ID.length + 1), payload);
		}
	}
}
/** Lets the time come for the next attempt at everything that waits. */
async function nextAttempt(): Promise<boolean> {
	const waiting = (await tasks()).filter(({ isFailed }) => !isFailed);
	const at = waiting.map(({ dueAt }) => dueAt).toSorted()[0];
	if (at === undefined) return false;
	const due = Temporal.Instant.from(at);
	if (Temporal.Instant.compare(due, clock.now()) > 0) {
		clock.advance(clock.now().until(due));
	}
	for (const { id, kind } of waiting) {
		await host.runJob(ID, kind === "hear" ? "hear" : "write", { id });
	}
	await work();
	return true;
}
const allAttempts = async () => {
	while (await nextAttempt());
};

const SERVICE = {
	name: "Local",
	address: ai.url,
	secret: "key-1",
	dropSecret: false,
	textModel: "writer",
	speechModel: "listener",
	allowsInternal: true,
};
async function serviceNamed(name: string, more: Partial<typeof SERVICE> = {}) {
	expect(
		await call(ADMIN, "saveService", { ...SERVICE, ...more, name }),
	).toEqual({});
	return (await call(ADMIN, "services")).find((entry) => entry.name === name)!
		.id;
}
const BY_PLUGIN = { actor: { kind: "plugin", id: ID } } as const;
const NOTICE = "Recordings go to our own machine.";
const setNotice = (notice: string) =>
	host.settingsOf(ID)!.global.set({ notice }, BY_PLUGIN);
const allow = (more: Record<string, unknown>, typeId = "board") =>
	call(ADMIN, "saveTypeSettings", {
		typeId,
		textService: "",
		textInternal: false,
		speechService: "",
		instructions: "",
		...more,
	});

const AGENDA = `## Welcome

The chair opens the meeting.

## Budget

We compared three offers.

\`\`\`internal
Mr Miller owes us 300 euros.
\`\`\`

## Staff {internal title="People"}

Anna gets a raise.
`;
let counter = 0;
function minutes(source = AGENDA, more: Partial<TestProtocol> = {}) {
	counter += 1;
	const found: TestProtocol = {
		id: randomUUID(),
		slug: `bd-${counter}`,
		typeId: "board",
		date: "2027-01-05",
		publicText: "",
		internalText: "",
		...more,
	};
	writeText(found, source, manifest);
	protocols.push(found);
	return found;
}
const panel = (found: TestProtocol, actor = EDITOR) =>
	call(actor, "panel", { protocolId: found.id });
const itemOf = async (found: TestProtocol, title: string) =>
	(await panel(found)).items.find((item) => item.title === title)!;
const hashOf = async (found: TestProtocol) => (await panel(found)).notice.hash;

async function confirm(found: TestProtocol, actor = EDITOR) {
	expect(
		await call(actor, "confirmNotice", {
			protocolId: found.id,
			notice: await hashOf(found),
		}),
	).toEqual({});
}
const suggest = async (found: TestProtocol, title: string, actor = EDITOR) =>
	(
		await call(actor, "suggest", {
			protocolId: found.id,
			anchor: (await itemOf(found, title)).anchor,
		})
	).problem;

const start = async (
	found: TestProtocol,
	more: Record<string, unknown> = {},
	actor = EDITOR,
) =>
	call(actor, "startRecording", {
		protocolId: found.id,
		name: "meeting.mp3",
		size: 5000,
		seconds: 60,
		notice: await hashOf(found),
		everybodyAgreed: true,
		...more,
	});
const [{ route }] = host.surfaces(ID).routes as unknown as [
	{
		path: string;
		route: {
			permission: string;
			maxBytes: number;
			body: string;
			resource(params: Record<string, string>): unknown;
			handler(bytes: Uint8Array, ctx: unknown): Promise<Response | undefined>;
		};
	},
];
const put = async (
	found: Pick<TestProtocol, "id">,
	recordingId: string,
	part: number | string,
	piece: number | string,
	content = "audio",
) => {
	const answer = await host.as(EDITOR, () =>
		host.db(ID).transaction((db) =>
			route.handler(new TextEncoder().encode(content), {
				db,
				actor: EDITOR,
				params: {
					protocolId: found.id,
					recordingId,
					part: String(part),
					piece: String(piece),
				},
			}),
		),
	);
	return answer?.status ?? 200;
};
const finish = async (
	found: Pick<TestProtocol, "id">,
	recordingId: string,
	part = 0,
	pieces = 1,
) =>
	(
		await call(EDITOR, "finishPart", {
			...{ protocolId: found.id, recordingId, part, pieces },
			type: "audio/ogg",
		})
	).finished;
/** Uploads a recording as the browser does. Each part is one piece that names the recording and the part. */
async function upload(
	found: TestProtocol,
	{ name = "meeting.mp3", seconds = 60 } = {},
): Promise<string> {
	const { id, missing } = await start(found, { name, seconds });
	for (const part of missing!) {
		expect(await put(found, id!, part, 0, `${name} ${part}`)).toBe(200);
		expect(await finish(found, id!, part)).toBe(true);
	}
	return id!;
}
const contentOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** A meeting type that allows everything, and an editor who has read the notice. */
async function everything(source = AGENDA) {
	const service = await serviceNamed("Local");
	await allow({
		textService: service,
		textInternal: true,
		speechService: service,
	});
	const found = minutes(source);
	await confirm(found);
	return { service, found };
}
const LONG = "And this goes on for quite a while without any result. ".repeat(
	5,
);
/** Lets the service hear one passage for each text. */
const says = (...texts: string[]) => {
	ai.hear = () => ({
		text: texts.join(" "),
		segments: texts.map((text, index) => ({
			start: index * 10,
			text: `${text} ${LONG}`,
		})),
	});
};
const isAssignment = (prompt: string) => prompt.includes('"starts"');
const prompts = () =>
	ai.asked.flatMap((entry) => (entry.kind === "write" ? [entry.prompt] : []));

async function fire(point: string, { id, typeId }: TestProtocol) {
	await host
		.db(ID)
		.transaction((tx) =>
			host.hooks.run(
				point as never,
				{ protocolId: id, typeId } as never,
				{ tx } as never,
			),
		);
	for (let round = 0; round < 3; round += 1) await host.deliverEvents();
}

beforeEach(async () => {
	for (const table of [
		"service",
		"recording",
		"suggestion",
		"confirmation",
		"_audit",
	]) {
		await host.admin`DELETE FROM ${host.admin(`plugin_tingbok_ai-assist.${table}`)}`;
	}
	for (const typeId of ["board", "club"]) {
		await host
			.settingsOf(ID)!
			.type(typeId)
			.set(
				{
					...{ textService: "", textInternal: false, speechService: "" },
					instructions: "",
				},
				BY_PLUGIN,
			);
	}
	await setNotice(NOTICE);
	seenJobs = host.enqueued.length;
	protocols.length = 0;
	ai.asked.length = 0;
	ai.answers.length = 0;
	ai.write = (prompt) =>
		isAssignment(prompt) ? '{"starts":[]}' : "The group talked.";
	ai.hear = () => ({ text: "Good evening." });
	// A new window for every limit.
	clock.advance({ hours: 24 });
});

it("starts", () => {
	expect([...host.failures]).toEqual([]);
});

describe("the services", () => {
	it("keep their key to themselves", async () => {
		const id = await serviceNamed("Local", {
			address: ` ${ai.url.slice(0, -1)} `,
		});
		expect(await call(ADMIN, "services")).toEqual([
			{
				...{ id, name: "Local", address: ai.url, hasSecret: true },
				...{ textModel: "writer", speechModel: "listener" },
				allowsInternal: true,
			},
		]);
		const [row] =
			await host.admin`SELECT secret FROM "plugin_tingbok_ai-assist".service`;
		expect(row!["secret"]).not.toContain("key-1");
		expect(await audits()).toEqual([
			{
				action: "service.created",
				subject: id,
				data: expect.objectContaining({ name: "Local", newSecret: true }),
			},
		]);
		expect(JSON.stringify(await audits())).not.toContain("key-1");
	});

	it("are for administrators only", () => {
		for (const name of [
			"services",
			"saveService",
			"removeService",
			"testService",
		] as const) {
			expect(host.action(ID, name)!.def.permission).toBe(
				"tingbok:ai-assist.manage",
			);
		}
	});

	it("say what is wrong with them", async () => {
		const id = await serviceNamed("Local");
		await serviceNamed("Other");
		const save = async (form: Record<string, unknown>) =>
			(await call(ADMIN, "saveService", { ...SERVICE, ...form })).problem;
		expect(await save({ name: " " })).toBe("name");
		expect(await save({ name: "Other" })).toBe("name-taken");
		expect(await save({ name: "New", address: "local" })).toBe("address");
		expect(await save({ name: "New", textModel: "", speechModel: "" })).toBe(
			"model",
		);
		expect(await save({ id: "gone" })).toBe("gone");
		expect(await save({ id })).toBeUndefined();
		for (let count = 2; count < SERVICES_MAX; count += 1) {
			await serviceNamed(`Service ${count}`);
		}
		expect(await save({ name: "New" })).toBe("too-many");
		expect(await save({ id })).toBeUndefined();
	});

	it("keep or forget the stored key", async () => {
		const id = await serviceNamed("Local");
		const save = (form: Record<string, unknown>) =>
			call(ADMIN, "saveService", { ...SERVICE, id, secret: "", ...form });
		const keyNow = async () => {
			ai.asked.length = 0;
			await call(ADMIN, "testService", { id });
			return ai.asked[0]!.key;
		};
		await save({ textModel: "bigger" });
		expect(await keyNow()).toBe("key-1");
		await save({ secret: "key-2" });
		expect(await keyNow()).toBe("key-2");
		await save({ dropSecret: true });
		expect(await keyNow()).toBeUndefined();
	});

	it("are another service at another address, which nobody has allowed yet", async () => {
		const id = await serviceNamed("Local");
		await allow({ textService: id, textInternal: true, speechService: id });
		const move = (form: Record<string, unknown>) =>
			call(ADMIN, "saveService", {
				...SERVICE,
				...{ id, address: "https://elsewhere.example.org/v1", secret: "" },
				...form,
			});
		expect(await move({})).toEqual({ problem: "secret" });
		expect(await move({ secret: "key-2" })).toEqual({});
		const [moved] = await call(ADMIN, "services");
		expect(moved!.id).not.toBe(id);
		const found = minutes();
		expect(await panel(found)).toMatchObject({
			...{ writes: false, writesInternal: false, hears: false },
		});
		// Without a key there is nothing to give again.
		expect(await move({ id: moved!.id, dropSecret: true })).toEqual({});
		const third = { id: moved!.id, address: "https://third.example.org" };
		expect(await move(third)).toEqual({});
		expect(await move(third)).toEqual({ problem: "gone" });
	});

	it("may need no key", async () => {
		await serviceNamed("Local", { secret: "" });
		expect(await call(ADMIN, "services")).toMatchObject([{ hasSecret: false }]);
	});

	it("can be tested", async () => {
		const id = await serviceNamed("Local");
		expect(await call(ADMIN, "testService", { id })).toEqual({});
		expect(ai.asked.map(({ kind, model }) => [kind, model])).toEqual([
			["write", "writer"],
			["hear", "listener"],
		]);
		ai.answers.push({ status: 401 });
		expect(await call(ADMIN, "testService", { id })).toEqual({
			problem: "status-401",
		});
		expect(await call(ADMIN, "testService", { id: "gone" })).toEqual({
			problem: "gone",
		});
	});

	it("can be removed", async () => {
		const id = await serviceNamed("Local");
		expect(await call(ADMIN, "removeService", { id })).toEqual({
			removed: true,
		});
		expect(await call(ADMIN, "removeService", { id })).toEqual({
			removed: false,
		});
		expect(await call(ADMIN, "services")).toEqual([]);
		expect((await audits()).at(-1)).toMatchObject({
			action: "service.removed",
			data: { name: "Local" },
		});
	});
});

describe("a meeting type", () => {
	const settings = () => call(ADMIN, "typeSettings", { typeId: "board" });

	it("allows nothing until somebody chooses", async () => {
		const id = await serviceNamed("Local");
		expect(await settings()).toEqual({
			hasNotice: true,
			services: [
				{ id, name: "Local", writes: true, hears: true, allowsInternal: true },
			],
			...{ textService: "", textInternal: false, speechService: "" },
			instructions: "",
		});
		const found = minutes();
		expect(await panel(found)).toMatchObject({
			...{ writes: false, writesInternal: false, hears: false },
		});
		expect(await suggest(found, "Budget")).toBe("not-allowed");
		expect(await start(found)).toEqual({ problem: "not-allowed" });
	});

	it("chooses services for what they take", async () => {
		const all = await serviceNamed("Local");
		const outside = await serviceNamed("Outside", { allowsInternal: false });
		const hears = await serviceNamed("Hears", { textModel: "" });
		expect(await allow({ textService: "gone" })).toEqual({ saved: false });
		expect(await allow({ textService: hears })).toEqual({ saved: false });
		expect(await allow({ speechService: outside })).toEqual({ saved: false });
		expect(await allow({ speechService: "gone" })).toEqual({ saved: false });
		expect(await allow({ textService: outside, textInternal: true })).toEqual({
			saved: false,
		});
		expect(await allow({ textInternal: true })).toEqual({ saved: false });
		const chosen = {
			...{ textService: all, textInternal: true, speechService: hears },
			instructions: "Only results.",
		};
		expect(await allow(chosen)).toEqual({ saved: true });
		expect(await settings()).toMatchObject(chosen);
		expect((await audits()).at(-1)).toMatchObject({
			action: "type-settings.saved",
			subject: "board",
			data: chosen,
		});
	});

	it("allows nothing without a notice of the administrators", async () => {
		const { found } = await everything();
		await setNotice("  ");
		expect((await settings()).hasNotice).toBe(false);
		expect(await panel(found)).toMatchObject({ writes: false, hears: false });
		expect(await suggest(found, "Budget")).toBe("not-allowed");
		expect(await start(found)).toEqual({ problem: "not-allowed" });
	});

	it("allows nothing more when its service may no longer get internal text", async () => {
		const { service, found } = await everything();
		await call(ADMIN, "saveService", {
			...SERVICE,
			...{ id: service, secret: "", allowsInternal: false },
		});
		expect(await panel(found)).toMatchObject({
			...{ writes: true, writesInternal: false, hears: false },
		});
	});
});

describe("a suggestion from the notes", () => {
	it("waits until its reader has confirmed the notice, and again after a change", async () => {
		const service = await serviceNamed("Local");
		await allow({ textService: service });
		const found = minutes();
		expect(await suggest(found, "Budget")).toBe("notice");
		expect(
			await call(EDITOR, "confirmNotice", {
				protocolId: found.id,
				notice: "another",
			}),
		).toEqual({ problem: "notice" });
		await confirm(found);
		expect(await suggest(found, "Budget")).toBeUndefined();
		// Everybody confirms for themselves.
		expect(await suggest(found, "Budget", ADMIN)).toBe("notice");
		await setNotice("A new notice.");
		expect(await suggest(found, "Budget")).toBe("notice");
		await confirm(found);
		expect(await suggest(found, "Budget")).toBeUndefined();
	});

	it("sends the public notes of one item and nothing internal", async () => {
		const service = await serviceNamed("Local", { allowsInternal: false });
		await allow({ textService: service, instructions: "No names." });
		const found = minutes();
		await confirm(found);
		expect(await suggest(found, "Budget")).toBeUndefined();
		expect(await itemOf(found, "Budget")).toMatchObject({
			suggestion: { source: "notes", state: "writing", text: "" },
		});
		expect(ai.asked).toEqual([]);
		await work();
		expect(await itemOf(found, "Budget")).toMatchObject({
			suggestion: { state: "ready", text: "The group talked." },
		});
		expect(ai.asked).toHaveLength(1);
		expect(ai.asked[0]).toMatchObject({ model: "writer", key: "key-1" });
		const [prompt] = prompts();
		expect(prompt).toContain("We compared three offers.");
		expect(prompt).toContain("No names.");
		for (const text of ["Miller", "Anna", "Staff", "chair"]) {
			expect(prompt).not.toContain(text);
		}
		expect(await tasks()).toEqual([]);
		expect((await audits()).at(-1)).toMatchObject({
			action: "suggestion.requested",
			subject: found.id,
			data: { service: "Local", source: "notes" },
		});
		expect(JSON.stringify(await audits())).not.toContain("offers");
	});

	it("is for an internal item only where internal text is allowed", async () => {
		const service = await serviceNamed("Local");
		await allow({ textService: service });
		const found = minutes();
		await confirm(found);
		expect(await suggest(found, "Staff")).toBe("not-allowed");
		await allow({ textService: service, textInternal: true });
		expect(await suggest(found, "Staff")).toBeUndefined();
		await work();
		expect(prompts()[0]).toContain("Anna gets a raise.");
	});

	it("leaves internal parts out of a public item also where they are allowed", async () => {
		const { found } = await everything();
		await suggest(found, "Budget");
		await work();
		expect(prompts()[0]).not.toContain("Miller");
	});

	it("does not go out when somebody forbids it before its turn", async () => {
		const { found } = await everything();
		await suggest(found, "Staff");
		await suggest(found, "Budget");
		await allow({ textService: (await call(ADMIN, "services"))[0]!.id });
		await work();
		expect(prompts()).toHaveLength(1);
		expect(prompts()[0]).not.toContain("Anna");
		expect((await itemOf(found, "Staff")).suggestion).toMatchObject({
			...{ state: "failed", lastError: "not-allowed" },
		});
	});

	it("needs an item with notes in a protocol that is not published", async () => {
		await everything();
		const found = minutes("## Welcome\n\n## Budget\n\nSome notes.\n");
		expect(await suggest(found, "Welcome")).toBe("empty");
		expect(
			await call(EDITOR, "suggest", { protocolId: found.id, anchor: "gone" }),
		).toEqual({ problem: "item" });
		found.publishedAt = clock.now().toString();
		expect(await suggest(found, "Budget")).toBe("published");
		expect(await panel(found)).toMatchObject({ writes: false, hears: false });
	});

	it("replaces the earlier one of its item, also under another title", async () => {
		const { found } = await everything();
		await suggest(found, "Welcome");
		await suggest(found, "Budget");
		await suggest(found, "Budget");
		await work();
		const rows = () =>
			host.admin`SELECT title FROM "plugin_tingbok_ai-assist".suggestion ORDER BY title`;
		expect([...(await rows())]).toEqual([
			{ title: "Budget" },
			{ title: "Welcome" },
		]);
		writeText(found, AGENDA.replace("## Budget", "## Money"), manifest);
		expect((await itemOf(found, "Money")).suggestion).toBeUndefined();
	});

	it("is limited for each hour", async () => {
		const { found } = await everything();
		for (let count = 0; count < 60; count += 1) {
			expect(await suggest(found, "Budget")).toBeUndefined();
		}
		expect(await suggest(found, "Budget")).toBe("limit");
	});

	it("is written in portions when the notes are long", async () => {
		const long = Array.from(
			{ length: 3 },
			(_, index) => `Paragraph ${index}. ${"word ".repeat(1200)}`,
		);
		const { found } = await everything(`## Budget\n\n${long.join("\n\n")}\n`);
		let written = 0;
		ai.write = () => `Portion ${(written += 1)}.`;
		await suggest(found, "Budget");
		await work();
		expect(written).toBe(3);
		expect((await itemOf(found, "Budget")).suggestion!.text).toBe(
			"Portion 1.\n\nPortion 2.\n\nPortion 3.",
		);
	});

	it("keeps what is written when the notes get shorter in between", async () => {
		const long = `${"word ".repeat(1500)}\n\n${"more ".repeat(1500)}`;
		const { found } = await everything(`## Budget\n\n${long}\n`);
		await suggest(found, "Budget");
		ai.write = () => {
			writeText(found, "## Budget\n\nShort.\n", manifest);
			return "The first portion.";
		};
		await work();
		expect(ai.asked).toHaveLength(1);
		expect((await itemOf(found, "Budget")).suggestion).toMatchObject({
			...{ state: "ready", text: "The first portion." },
		});
	});

	it("fails when its item or its notes are gone, or the answer says nothing", async () => {
		const { found } = await everything();
		await suggest(found, "Budget");
		writeText(found, "## Budget\n", manifest);
		await work();
		expect((await itemOf(found, "Budget")).suggestion).toMatchObject({
			lastError: "gone",
		});
		writeText(found, AGENDA, manifest);
		await suggest(found, "Budget");
		writeText(found, "## Other\n", manifest);
		await work();
		expect((await tasks())[0]).toMatchObject({ lastError: "gone" });
		writeText(found, AGENDA, manifest);
		await suggest(found, "Budget");
		ai.write = () => "```\n```";
		await allAttempts();
		expect((await itemOf(found, "Budget")).suggestion).toMatchObject({
			...{ state: "failed", lastError: "empty-answer" },
		});
	});
});

describe("accepting a suggestion", () => {
	it("puts a block into the protocol that somebody has to check", async () => {
		const { found } = await everything();
		await suggest(found, "Budget");
		const { suggestion } = await itemOf(found, "Budget");
		const accept = (id = suggestion!.id) =>
			call(EDITOR, "accept", { protocolId: found.id, id });
		expect(await accept()).toEqual({ problem: "gone" });
		await work();
		expect(await accept()).toEqual({});
		expect(await accept()).toEqual({ problem: "gone" });
		const append = host.itemAppends.at(-1)!;
		expect(append).toMatchObject({ protocolId: found.id, actor: EDITOR });
		expect(append.markdown).toBe(
			`\`\`\`ai-text\n---\nref: "${suggestion!.id}"\nfrom: notes\n---\nThe group talked.\n\`\`\``,
		);
		expect((await itemOf(found, "Budget")).suggestion).toBeUndefined();
		expect((await audits()).at(-1)).toMatchObject({
			action: "suggestion.accepted",
			subject: found.id,
		});

		writeText(found, `## Budget\n\n${append.markdown}\n`, manifest);
		expect(uncheckedRule.check!(found.tree!, {} as never)).toHaveLength(1);
		const check = (ref = suggestion!.id) =>
			call(EDITOR, "check", { protocolId: found.id, ref });
		expect(await check("another")).toEqual({ checked: false });
		expect(await check()).toEqual({ checked: true });
		expect(await check()).toEqual({ checked: false });
		const text = await host.as(EDITOR, () =>
			reader.readText(found.id, { version: "internal" }),
		);
		expect(text).toBe("## Budget\n\nThe group talked.\n");
		expect((await audits()).at(-1)).toMatchObject({ action: "text.checked" });
	});

	it("puts it there once when two people click", async () => {
		const { found } = await everything();
		await suggest(found, "Budget");
		await work();
		const { suggestion } = await itemOf(found, "Budget");
		const before = host.itemAppends.length;
		const answers = await Promise.all(
			[EDITOR, ADMIN].map((actor) =>
				call(actor, "accept", { protocolId: found.id, id: suggestion!.id }),
			),
		);
		expect(answers).toContainEqual({});
		expect(answers).toContainEqual({ problem: "gone" });
		expect(host.itemAppends).toHaveLength(before + 1);
	});

	it("keeps it while its item is not there", async () => {
		const { found } = await everything();
		await suggest(found, "Budget");
		await work();
		const { suggestion } = await itemOf(found, "Budget");
		writeText(found, "## Other\n", manifest);
		expect(
			await call(EDITOR, "accept", {
				protocolId: found.id,
				id: suggestion!.id,
			}),
		).toEqual({ problem: "item" });
		writeText(found, AGENDA, manifest);
		expect((await itemOf(found, "Budget")).suggestion).toEqual(suggestion);
	});

	it("can be refused", async () => {
		const { found } = await everything();
		await suggest(found, "Budget");
		const { suggestion } = await itemOf(found, "Budget");
		const other = minutes();
		const discard = (protocolId: string) =>
			call(EDITOR, "discard", { protocolId, id: suggestion!.id });
		expect(await discard(other.id)).toEqual({ discarded: false });
		expect(await discard(found.id)).toEqual({ discarded: true });
		await work();
		expect(ai.asked).toEqual([]);
		expect(await tasks()).toEqual([]);
	});
});

describe("a recording", () => {
	it("needs the consent of everybody, and says who confirmed it", async () => {
		const { found } = await everything();
		await expect(start(found, { everybodyAgreed: false })).rejects.toThrow();
		expect(await start(found, { notice: "another" })).toEqual({
			problem: "notice",
		});
		const { id, missing } = await start(found);
		expect(missing).toEqual([0]);
		expect((await audits()).at(-1)).toEqual({
			action: "recording.consent-confirmed",
			subject: found.id,
			data: { recording: id, seconds: 60, notice: await hashOf(found) },
		});
		found.publishedAt = clock.now().toString();
		expect(await start(found)).toEqual({ problem: "published" });
	});

	it("is heard part by part, and its audio is deleted at once", async () => {
		const { found } = await everything();
		ai.hear = ({ bytes }) => ({ text: `Heard ${contentOf(bytes)}.` });
		const id = await upload(found, { seconds: PART_SECONDS + 30 });
		expect(await panel(found)).toMatchObject({
			recordings: [
				{ id, name: "meeting.mp3", parts: 2, missing: [], heard: 0 },
			],
			passages: [],
		});
		expect(await partsWithAudio(storage, found.id)).toHaveLength(2);
		await work();
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
		const { passages, recordings } = await panel(found);
		expect(passages).toEqual([
			{
				...{ id: `${id}/0/0`, recordingId: id },
				...{ at: 0, text: "Heard meeting.mp3 0." },
			},
			{
				...{ id: `${id}/1/0`, recordingId: id },
				...{ at: PART_SECONDS, text: "Heard meeting.mp3 1." },
			},
		]);
		expect(recordings[0]).toMatchObject({ heard: 2 });
		expect(
			ai.asked.filter(({ kind }) => kind === "hear").map(({ model }) => model),
		).toEqual(["listener", "listener"]);
		expect(await tasks()).toEqual([]);
	});

	it("can be silent", async () => {
		const { found } = await everything();
		ai.hear = () => ({ text: "" });
		await upload(found);
		await work();
		expect(await panel(found)).toMatchObject({
			recordings: [{ heard: 1 }],
			passages: [],
		});
		// Nothing was said, so there is nothing to look through.
		expect(ai.asked).toHaveLength(1);
	});

	it("goes on where an upload stopped", async () => {
		const { found } = await everything();
		const { id } = await start(found, { seconds: PART_SECONDS * 3 });
		await put(found, id!, 1, 0);
		await finish(found, id!, 1);
		expect(await start(found, { seconds: PART_SECONDS * 3 })).toEqual({
			...{ id, missing: [0, 2] },
		});
		// Another file is another recording.
		const other = await start(found, { seconds: PART_SECONDS * 3, size: 1 });
		expect(other.id).not.toBe(id);
		expect(
			(await audits()).filter(({ action }) =>
				action.startsWith("recording.consent"),
			),
		).toHaveLength(3);
	});

	it("arrives only complete", async () => {
		const { found } = await everything();
		const { id } = await start(found);
		expect(await finish(found, id!)).toBe(false);
		await put(found, id!, 0, 0);
		await put(found, id!, 0, 2);
		expect(await finish(found, id!, 0, 2)).toBe(false);
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
		await put(found, id!, 0, 0, "first ");
		await put(found, id!, 0, 1, "second");
		expect(await finish(found, id!, 0, 2)).toBe(true);
		// A second window that sends the same changes nothing.
		expect(await put(found, id!, 0, 0, "other")).toBe(200);
		expect(await finish(found, id!, 0, 2)).toBe(true);
		await work();
		const [heard] = ai.asked;
		expect(heard!.kind === "hear" && contentOf(heard!.bytes)).toBe(
			"first second",
		);
	});

	it("is heard once when two windows finish the same part", async () => {
		const { found } = await everything();
		const { id } = await start(found);
		await put(found, id!, 0, 0);
		const { list } = storage;
		let isFirst = true;
		vi.spyOn(storage, "list").mockImplementation(async (query) => {
			if (isFirst) {
				isFirst = false;
				expect(await finish(found, id!)).toBe(true);
			}
			return list(query);
		});
		expect(await finish(found, id!)).toBe(true);
		expect(await tasks()).toHaveLength(1);
		vi.mocked(storage.list).mockRestore();
	});

	it("takes pieces only for a place that is there", async () => {
		const { found } = await everything();
		const { id } = await start(found);
		expect(await put(found, id!, 1, 0)).toBe(404);
		expect(await put(found, id!, "x", 0)).toBe(404);
		expect(await put(found, id!, 0, "../1")).toBe(404);
		expect(await put(found, "gone", 0, 0)).toBe(404);
		expect(await put(minutes(), id!, 0, 0)).toBe(404);
		expect(await finish(found, id!, 1)).toBe(false);
		expect(await finish(found, "gone")).toBe(false);
		await allow({});
		expect(await put(found, id!, 0, 0)).toBe(404);
		expect(await finish(found, id!)).toBe(false);
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
	});

	it("has an address for its pieces that asks for the right to edit", () => {
		expect(route).toMatchObject({
			...{ permission: "core:protocol.edit", body: "raw" },
			maxBytes: PIECE_BYTES,
		});
		expect(route.resource({ protocolId: "p" })).toEqual({ protocolId: "p" });
		const path = piecePath({
			...{ protocolId: "p", recordingId: "r", part: 1, piece: 2 },
		});
		expect(path).toBe(
			`/api/v1/plugins/tingbok/ai-assist${PIECE_ROUTE.replace(":protocolId", "p").replace(":recordingId", "r").replace(":part", "1").replace(":piece", "2")}`,
		);
	});

	it("leaves nothing behind when it is deleted while a piece arrives", async () => {
		const { found } = await everything();
		const { id } = await start(found);
		const { put: store } = storage;
		vi.spyOn(storage, "put").mockImplementationOnce(async (...args) => {
			await store(...args);
			await host.admin`DELETE FROM "plugin_tingbok_ai-assist".recording`;
		});
		expect(await put(found, id!, 0, 0)).toBe(404);
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
	});

	it("can be deleted at any time", async () => {
		const { found } = await everything();
		const id = await upload(found);
		const remove = (protocolId = found.id) =>
			call(EDITOR, "removeRecording", { protocolId, recordingId: id });
		expect(await remove(minutes().id)).toEqual({ removed: false });
		expect(await remove()).toEqual({ removed: true });
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
		await work();
		expect(ai.asked).toEqual([]);
		expect((await panel(found)).recordings).toEqual([]);
		expect((await audits()).at(-1)).toMatchObject({
			action: "recording.removed",
			data: { recording: id },
		});
	});

	it("does not come back when it is deleted while it is heard", async () => {
		const { found } = await everything();
		const id = await upload(found);
		ai.hear = async () => {
			await call(EDITOR, "removeRecording", {
				...{ protocolId: found.id, recordingId: id },
			});
			return { text: "Too late." };
		};
		await work();
		expect((await panel(found)).passages).toEqual([]);
		expect(await tasks()).toEqual([]);
	});

	it("has limits", async () => {
		const { found } = await everything();
		const seconds = PART_SECONDS * PARTS_MAX;
		expect(await start(found, { seconds: seconds + 1 })).toEqual({
			problem: "too-many",
		});
		for (let count = 0; count < RECORDINGS_MAX; count += 1) {
			await start(found, { name: `${count}.mp3`, seconds });
		}
		expect(await start(found)).toEqual({ problem: "too-many" });
		for (let count = RECORDINGS_MAX; count < 40; count += 1) {
			expect((await start(minutes())).problem).toBeUndefined();
		}
		expect(await start(minutes())).toEqual({ problem: "limit" });
	});
});

describe("where the agenda items begin", () => {
	it("is suggested by the model once all parts are heard", async () => {
		const { found } = await everything();
		says("Welcome everybody.", "Now to the money.", "Now to Anna.");
		ai.write = (prompt) =>
			isAssignment(prompt)
				? 'Here: {"starts":[{"item":1,"passage":1},{"item":2,"passage":2},{"item":3,"passage":3}]}'
				: "Written.";
		const id = await upload(found);
		await work();
		const [prompt] = prompts();
		expect(prompt).toContain("1. Welcome\n2. Budget\n3. Staff");
		expect(prompt).toContain("[2] Now to the money.");
		expect(prompt).toContain("No item has begun before");
		expect((await panel(found)).items.map(({ start }) => start)).toEqual([
			`${id}/0/0`,
			`${id}/0/1`,
			`${id}/0/2`,
		]);

		// A suggestion then sends only the passages of its item.
		expect(await suggest(found, "Budget")).toBeUndefined();
		expect((await itemOf(found, "Budget")).suggestion!.source).toBe(
			"transcript",
		);
		await work();
		const request = prompts().at(-1)!;
		expect(request).toContain("Now to the money.");
		expect(request).toContain("We compared three offers.");
		for (const text of ["Welcome everybody", "Now to Anna", "Miller"]) {
			expect(request).not.toContain(text);
		}
	});

	it("is said while the model still looks, or could not", async () => {
		const { found } = await everything();
		says("Welcome.");
		await upload(found);
		await host.runJob(ID, "hear", { id: (await tasks())[0]!.id });
		expect((await panel(found)).recordings[0]).toMatchObject({
			...{ heard: 1, assigning: "waiting" },
		});
		ai.answers.push({ status: 401 });
		await work();
		expect((await panel(found)).recordings[0]).toMatchObject({
			assigning: "failed",
		});
	});

	it("can be moved by hand, and stays as somebody set it", async () => {
		const { found } = await everything();
		says("Welcome.", "Money.", "More money.");
		const id = await upload(found);
		await work();
		const set = async (title: string, passage: string | null) =>
			call(EDITOR, "setStart", {
				protocolId: found.id,
				anchor: (await itemOf(found, title)).anchor,
				passage,
			});
		expect(await set("Budget", `${id}/0/1`)).toEqual({ saved: true });
		expect(await set("Budget", `${id}/0/2`)).toEqual({ saved: true });
		expect((await itemOf(found, "Budget")).start).toBe(`${id}/0/2`);
		expect(await set("Budget", "gone")).toEqual({ saved: false });
		expect(
			await call(EDITOR, "setStart", {
				...{ protocolId: found.id, anchor: "gone", passage: null },
			}),
		).toEqual({ saved: false });

		expect(await set("Welcome", `${id}/0/0`)).toEqual({ saved: true });
		// A second recording is looked through from where the first one ended.
		ai.write = () =>
			'{"starts":[{"item":2,"passage":4},{"item":3,"passage":5}]}';
		const second = await upload(found, { name: "after the break.mp3" });
		await work();
		expect(prompts().at(-1)).toContain("the meeting was at item 2");
		expect((await itemOf(found, "Budget")).start).toBe(`${id}/0/2`);
		expect((await itemOf(found, "Staff")).start).toBe(`${second}/0/1`);

		// While nobody knows which item was meant, the start is not shown.
		writeText(found, AGENDA.replace("## Budget", "## Money"), manifest);
		expect((await itemOf(found, "Money")).start).toBeUndefined();
		writeText(found, AGENDA, manifest);
		expect(await set("Budget", null)).toEqual({ saved: true });
		expect((await itemOf(found, "Budget")).start).toBeUndefined();
	});

	it("is looked for step by step in a long recording", async () => {
		const { found } = await everything();
		says(...Array.from({ length: 60 }, (_, index) => `Passage ${index}.`));
		await upload(found);
		await work();
		expect(prompts().length).toBeGreaterThan(1);
		expect(prompts()[1]).not.toContain("[1] ");
		expect(await tasks()).toEqual([]);
	});

	it("is not looked for without permission or without an agenda", async () => {
		const { service, found } = await everything();
		await allow({ speechService: service });
		await upload(found);
		await work();
		await allow({
			...{ textService: service, textInternal: true, speechService: service },
		});
		await upload(minutes("No agenda.\n"));
		await work();
		expect(prompts()).toEqual([]);
		expect(await tasks()).toEqual([]);
	});

	it("does not send a transcript any more once that is forbidden", async () => {
		const { service, found } = await everything();
		says("Welcome.");
		ai.write = () => '{"starts":[{"item":2,"passage":1}]}';
		await upload(found);
		await work();
		ai.asked.length = 0;
		await suggest(found, "Budget");
		await allow({ textService: service, speechService: service });
		await work();
		expect(ai.asked).toEqual([]);
		// The notes are still allowed.
		await suggest(found, "Budget");
		expect((await itemOf(found, "Budget")).suggestion!.source).toBe("notes");
	});
});

it("does nothing for what was deleted a moment ago", async () => {
	const { hear, assign, write } = createWork({
		db: host.db(ID),
		agendaOf: async () => [],
	} as never);
	const gone = { recordingId: "gone", suggestionId: "gone" } as Task;
	for (const step of [hear, assign, write]) {
		const { isLast, save } = await step(gone);
		expect(isLast).toBe(true);
		await save(host.db(ID));
	}
	expect(ai.asked).toEqual([]);
});

it("says in an export which text nobody has checked", async () => {
	const render = (block: string) =>
		host.hooks.run(
			"export.pdf.block" as never,
			{
				...{ protocolId: "p", typeId: "board", version: "public" },
				...{ block, attributes: {}, body: "" },
			} as never,
			{ inner: async () => "<p>We buy chairs.</p>" } as never,
		);
	expect(await render("ai-text")).toBe(
		"<blockquote><p><strong>Written by AI, not checked yet</strong></p><p>We buy chairs.</p></blockquote>",
	);
	expect(await render("motion")).toBe("<p>We buy chairs.</p>");
});

describe("a service that does not answer", () => {
	it("is asked again for a while, longer after each time", async () => {
		const { found } = await everything();
		await suggest(found, "Budget");
		ai.answers.push(...Array.from({ length: 9 }, () => ({ status: 503 })));
		await work();
		const [waiting] = await tasks();
		expect(waiting).toMatchObject({
			...{ attempts: 1, isFailed: false, lastError: "status-503" },
			dueAt: clock
				.now()
				.add({ seconds: pauseAfter(1) })
				.toString({ smallestUnit: "millisecond" }),
		});
		expect((await itemOf(found, "Budget")).suggestion).toMatchObject({
			state: "writing",
		});
		await allAttempts();
		expect(ai.asked).toHaveLength(ATTEMPTS_MAX);
		const { suggestion } = await itemOf(found, "Budget");
		expect(suggestion).toMatchObject({
			...{ state: "failed", lastError: "status-503" },
		});
		// The log says what happened and nothing of the content.
		const log = JSON.stringify(host.logs);
		expect(log).toContain("status-503");
		expect(log).not.toContain("offers");

		ai.answers.length = 0;
		const retry = (id: string) =>
			call(EDITOR, "retry", { protocolId: found.id, id });
		expect(await retry("another")).toEqual({ queued: 0 });
		expect(await retry(suggestion!.id)).toEqual({ queued: 1 });
		await work();
		expect((await itemOf(found, "Budget")).suggestion).toMatchObject({
			state: "ready",
		});
	});

	it("is not asked again when that cannot help", async () => {
		const { found } = await everything();
		const id = await upload(found);
		ai.answers.push({ status: 401 });
		await work();
		expect(ai.asked).toHaveLength(1);
		expect((await panel(found)).recordings[0]).toMatchObject({
			...{ heard: 0, failed: "status-401" },
		});
		expect(await partsWithAudio(storage, found.id)).toHaveLength(1);
		await call(EDITOR, "retry", { protocolId: found.id, id });
		await work();
		expect((await panel(found)).recordings[0]).toMatchObject({ heard: 1 });
	});

	it("cannot hear a part whose audio is gone", async () => {
		const { found } = await everything();
		await upload(found);
		for (const { key } of await storage.list({ prefix: found.id })) {
			await storage.delete(key);
		}
		await work();
		expect(ai.asked).toEqual([]);
		expect((await panel(found)).recordings[0]).toMatchObject({
			failed: "gone",
		});
	});

	it("is asked by one of two jobs, and by the next one when that stops", async () => {
		const { found } = await everything();
		await suggest(found, "Budget");
		clock.advance({ seconds: 1 });
		const [{ id }] = (await tasks()) as [Task];
		await Promise.all(
			Array.from({ length: 4 }, () => host.runJob(ID, "write", { id })),
		);
		expect(ai.asked).toHaveLength(1);

		await suggest(found, "Budget");
		clock.advance({ seconds: 1 });
		const [{ id: second }] = (await tasks()) as [Task];
		// An instance that claimed the work and went away.
		await host.admin`UPDATE "plugin_tingbok_ai-assist".task
			SET claims = 1, due_at = ${clock.now().add({ minutes: 16 }).toString({ smallestUnit: "millisecond" })}`;
		await host.runJob(ID, "write", { id: second });
		expect(ai.asked).toHaveLength(1);
		clock.advance({ minutes: 16 });
		await host.runJob(ID, "write", { id: second });
		expect(ai.asked).toHaveLength(2);
		expect(await tasks()).toEqual([]);
	});
});

describe("how long things are kept", () => {
	const rows = async () => {
		const counts: Record<string, number> = {};
		for (const table of ["recording", "passage", "start", "suggestion"]) {
			const [row] =
				await host.admin`SELECT count(*)::int AS n FROM ${host.admin(`plugin_tingbok_ai-assist.${table}`)}`;
			counts[table] = row!["n"] as number;
		}
		return counts;
	};
	const NOTHING = { recording: 0, passage: 0, start: 0, suggestion: 0 };
	async function filled() {
		const { found } = await everything();
		ai.write = () => '{"starts":[{"item":2,"passage":1}]}';
		await upload(found);
		await work();
		await suggest(found, "Budget");
		// One more whose audio still waits.
		await upload(found, { name: "second.mp3" });
		expect(await rows()).toEqual({
			...{ recording: 2, passage: 1, start: 1, suggestion: 1 },
		});
		return found;
	}
	const tidy = (found: TestProtocol) =>
		host.runJob(ID, "tidy", { protocolId: found.id });
	const nextTidy = () =>
		host.enqueued.slice(seenJobs).filter(({ name }) => name === `${ID}/tidy`);

	it("ends when the protocol is published", async () => {
		const found = await filled();
		await fire("protocol.publish", found);
		// The event was late: the protocol is a draft again.
		expect((await rows()).recording).toBe(2);
		found.publishedAt = clock.now().toString();
		await fire("protocol.publish", found);
		expect(await rows()).toEqual(NOTHING);
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
		expect(await tasks()).toEqual([]);
	});

	it("ends when the protocol is deleted", async () => {
		const found = await filled();
		protocols.length = 0;
		await fire("protocol.delete", found);
		await fire("protocol.publish", found);
		expect(await rows()).toEqual(NOTHING);
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
	});

	it("ends after thirty days in any case", async () => {
		const found = await filled();
		clock.advance({ hours: 24 * KEEP_DAYS - 1 });
		seenJobs = host.enqueued.length;
		await tidy(found);
		expect((await rows()).recording).toBe(2);
		expect(nextTidy()).toHaveLength(1);
		clock.advance({ hours: 1 });
		seenJobs = host.enqueued.length;
		await tidy(found);
		expect(await rows()).toEqual(NOTHING);
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
		expect(nextTidy()).toEqual([]);
	});

	it("gives up an upload that nobody finishes, but not its finished parts", async () => {
		const { found } = await everything();
		const { id } = await start(found, { seconds: PART_SECONDS * 2 });
		await put(found, id!, 0, 0);
		await finish(found, id!);
		await put(found, id!, 1, 0);
		await tidy(found);
		expect(await partsWithAudio(storage, found.id)).toHaveLength(2);
		clock.advance({ hours: 24 });
		await tidy(found);
		expect(await partsWithAudio(storage, found.id)).toEqual([
			{ recordingId: id, part: 0 },
		]);
	});

	it("clears away audio that is left although its part was heard", async () => {
		const { found } = await everything();
		const id = await upload(found);
		vi.spyOn(storage, "delete").mockRejectedValueOnce(new Error("offline"));
		await expect(work()).rejects.toThrow("offline");
		expect(await partsWithAudio(storage, found.id)).toEqual([
			{ recordingId: id, part: 0 },
		]);
		await tidy(found);
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
	});

	it("reads and deletes many files", async () => {
		const found = minutes();
		for (let piece = 0; piece < 1001; piece += 1) {
			await storage.put(
				`${found.id}/${String(piece).padStart(4, "0")}/00/00`,
				new Uint8Array(1),
			);
		}
		expect(await partsWithAudio(storage, found.id)).toHaveLength(1001);
		await fire("protocol.delete", found);
		expect(await partsWithAudio(storage, found.id)).toEqual([]);
	});
});

it("tells the open pages of the editors about changes", async () => {
	const { found } = await everything();
	const before = host.liveChanges.length;
	await suggest(found, "Budget");
	await work();
	expect(host.liveChanges.slice(before)).toContainEqual(
		expect.objectContaining({ params: { protocolId: found.id } }),
	);
	const [topic] = host.surfaces(ID).live;
	const mayListen = (reader: ActorRef) =>
		topic!.allow({ protocolId: found.id }, reader);
	expect(await mayListen(EDITOR)).toBe(true);
	expect(await mayListen(user("reader"))).toBe(false);
});

// -- Datasets ------------------------------------------------------------------------------------------------

describe("the datasets", () => {
	const P1 = "0198c000-0000-7000-8000-000000000001";
	const P2 = "0198c000-0000-7000-8000-000000000002";
	const isoDay = (day: number) => `2026-12-0${day}T12:00:00.000Z`;

	async function seed() {
		const seeded = await createTestHost({
			...options,
			protocols: [P1, P2].map((id) => ({
				...{ id, typeId: id === P1 ? "board" : "club", date: "2026-12-01" },
				...{ publicText: "", internalText: "" },
			})),
		} as never);
		const { admin } = seeded;
		for (const table of ["recording", "suggestion", "confirmation"]) {
			await admin`DELETE FROM ${admin(`plugin_tingbok_ai-assist.${table}`)}`;
		}
		for (const [day, userId, protocolId, typeId] of [
			[1, "u-1", P1, "board"],
			[2, "u-2", P1, "board"],
			[3, "u-1", P2, "club"],
		] as const) {
			const common = {
				id: `r-${day}`,
				protocol_id: protocolId,
				type_id: typeId,
				user_id: userId,
				created_at: isoDay(day),
			};
			await admin`INSERT INTO "plugin_tingbok_ai-assist".recording ${admin({ ...common, name: `${day}.mp3`, size: "1", seconds: 60, parts: 1 })}`;
			await admin`INSERT INTO "plugin_tingbok_ai-assist".part ${admin({ recording_id: common.id, number: 0, pieces: 1, type: "audio/ogg", is_heard: true })}`;
			await admin`INSERT INTO "plugin_tingbok_ai-assist".passage ${admin({ recording_id: common.id, part: 0, place: 0, at: 5, text: `Said on day ${day}` })}`;
			await admin`INSERT INTO "plugin_tingbok_ai-assist".suggestion ${admin({ ...common, anchor: `a-${day}`, title: "Budget", source: "notes", text: `Text of day ${day}` })}`;
			await admin`INSERT INTO "plugin_tingbok_ai-assist".confirmation ${admin({ user_id: `u-${day}`, notice: "hash", at: isoDay(day) })}`;
		}
		return seeded;
	}
	const cutoff = Temporal.Instant.from(isoDay(3));
	for (const [name, owners] of [
		["recordings", { user: "u-1", protocol: P1, meetingType: "board" }],
		["suggestions", { user: "u-1", protocol: P1, meetingType: "board" }],
		["confirmations", { user: "u-1" }],
	] as const) {
		for (const check of datasetChecks({
			dataset: `${ID}/${name}`,
			setup: async () => ({ host: await seed(), cutoff, owners }),
		})) {
			it(check.name, check.run);
		}
	}

	it("tell an account what is its own, and nothing of what others said", async () => {
		const seeded = await seed();
		try {
			const disclose = async (name: string, id: string) =>
				JSON.stringify(
					await seeded.datasets.disclose(`${ID}/${name}` as never, {
						ids: [id],
						subject: { user: ["u-1"] },
						locale: "en",
						timeZone: "UTC",
					}),
				);
			const recording = await disclose("recordings", "r-1");
			expect(recording).toContain("1.mp3");
			expect(recording).not.toContain("Said on day");
			// A user who may not read the internal parts of the protocol does not get the text.
			const own = await seeded.as(user("u-1"), () =>
				disclose("suggestions", "r-1"),
			);
			expect(own).not.toContain("Text of day");
			const insider = await seeded.as(EDITOR, () =>
				disclose("suggestions", "r-1"),
			);
			expect(insider).toContain("Text of day 1");
			expect(await disclose("confirmations", "u-1")).toContain("hash");
			const titles = await seeded.datasets.titles(`${ID}/recordings`, ["r-1"]);
			expect([...titles.values()]).toEqual(["1.mp3"]);
		} finally {
			await seeded.close();
		}
	});
});
