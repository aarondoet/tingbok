import {
	definePlugin,
	type PluginExports,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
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
import {
	startPaperless,
	startWebdav,
} from "../../tests/helpers/archive-service.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import type { declared } from "./actions.ts";
import manifest from "./manifest.ts";
import type { Target, Upload } from "./schema.ts";
import server from "./server.ts";
import { type Moment, type Subscription, TARGETS_MAX } from "./types.ts";
import { ATTEMPTS_MAX, pauseAfter } from "./uploads.ts";

const ID = "tingbok:archive" as PluginId;
const BASE = "https://t.example.org";
const user = (id: string): ActorRef => ({ kind: "user", id });
const ADMIN = user("admin");
/** Edits protocols, and may not read the internal parts. */
const EDITOR = user("editor");

const { env } = await useTestDatabase();
useLocale("en");

// -- What the plugin uses of the plugins it can do without --------------------------------------------------

const small = (
	id: string,
	version: string,
	setup: (ctx: ServerContext) => unknown,
): TestPlugin => ({
	manifest: definePlugin({
		id: id as PluginId,
		version,
		apiVersion: ">=0.0.0",
		title: manifest.title,
		description: manifest.description,
	}),
	server: { actions: {}, setup } as never,
});

type Mail = Parameters<PluginExports["builtin:mail"]["sendMail"]>[0];
const mails: Mail[] = [];
let mailWorks = true;
const mail = small("builtin:mail", "0.7.0", () => ({
	isConfigured: async () => mailWorks,
	sendMail: async (input: Mail) => {
		const duplicate = mails.some(
			({ idempotencyKey }) => idempotencyKey === input.idempotencyKey,
		);
		if (!duplicate) mails.push(input);
		return { deliveryId: "d", state: "queued", duplicate };
	},
}));
/** The approvals of minutes, by protocol. */
const approvals: Record<string, { state: string; stale?: boolean }> = {};
const meetings = small("builtin:meetings", "0.12.0", (ctx) => {
	ctx.events.define(
		"protocol.approval-changed",
		v.object({ protocolId: v.string(), state: v.string() }),
	);
	return { approvalOf: async (id: string) => approvals[id] };
});
/** The signed PDFs, by protocol and version. */
const signedFiles: Record<string, Partial<Record<string, Uint8Array>>> = {};
const signatures = small("tingbok:signatures", "0.1.0", (ctx) => {
	ctx.events.define(
		"protocol.signed",
		v.object({ protocolId: v.string(), typeId: v.string() }),
	);
	return {
		statusOf: async (id: string) => ({
			state: signedFiles[id] === undefined ? "open" : "signed",
		}),
		signedPdf: async (input: { protocolId: string; version: string }) => {
			const bytes = signedFiles[input.protocolId]?.[input.version];
			return bytes && { bytes, filename: "signed.pdf" };
		},
	};
});

const plugin: TestPlugin = {
	manifest,
	server: server as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};
const all = [plugin, mail, meetings, signatures];

for (const check of conformanceChecks({
	plugins: all,
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

const dav = await startWebdav();
afterAll(() => dav.close());
const paperless = await startPaperless();
afterAll(() => paperless.close());

const clock = new FakeClock("2027-01-05T12:00:00Z");
vi.spyOn(Temporal.Now, "instant").mockImplementation(() => clock.now());

const protocols: TestProtocol[] = [];
const options = {
	database: databaseFromEnv(env),
	baseUrl: BASE,
	timeZone: "Europe/Berlin",
	clock,
	protocols,
	protocolAccess: { internal: ["admin"], edit: ["admin", "editor"] },
	types: [
		{ id: "board", name: "Board", internalReaders: ["admin"] },
		{ id: "club", name: "Club", internalReaders: ["admin"] },
		{ id: "blank", name: " ", internalReaders: ["admin"] },
	],
	// More accounts than are read at a time.
	users: [
		...Array.from({ length: 100 }, (_unused, index) => ({
			id: `a-${String(index).padStart(3, "0")}`,
			name: "Member",
			email: `member-${index}@example.org`,
			locale: "en",
		})),
		{ id: "admin", name: "Admin", email: "admin@example.org", locale: "en" },
		{ id: "second", name: "Zweite", email: "second@example.org", locale: "de" },
	],
	permits: (actor: { kind: string; id?: string }, permission: string) => {
		if (actor.kind === "system") return true;
		switch (permission) {
			case "tingbok:archive.manage":
				return actor.id === "admin" || actor.id === "second";
			case "core:meeting-type.manage":
				return actor.id === "admin";
			case "core:protocol.edit":
				return actor.id === "admin" || actor.id === "editor";
			case "core:protocol.read-internal":
				return actor.id === "admin";
			default:
				return true;
		}
	},
};
const host: TestHost = await createTestHost({
	plugins: all,
	...options,
} as never);
afterAll(() => host.close());

it("starts with everything it can use", () => {
	expect([...host.failures]).toEqual([]);
});

// -- Doing things --------------------------------------------------------------------------------------------

type Answers = {
	[N in keyof typeof declared]: v.InferOutput<(typeof declared)[N]["output"]>;
};
async function callOn<N extends keyof typeof declared>(
	on: TestHost,
	actor: ActorRef,
	name: N,
	input: Record<string, unknown> = {},
): Promise<Answers[N]> {
	return (await on.as(actor, () =>
		on.db(ID).transaction(async (tx) =>
			on.action(ID, name)!.def.handler(input as never, {
				db: tx,
				actor: actor as never,
			}),
		),
	)) as Answers[N];
}
const call = <N extends keyof typeof declared>(
	actor: ActorRef,
	name: N,
	input: Record<string, unknown> = {},
) => callOn(host, actor, name, input);

const targetRow = async () =>
	(
		(await host.admin`
			SELECT *, is_failing AS "isFailing" FROM plugin_tingbok_archive.target`) as unknown as Target[]
	)[0]!;
const uploads = async () =>
	(await host.admin`
		SELECT id, target_id AS "targetId", protocol_id AS "protocolId", state, attempts, due_at AS "dueAt",
			last_error AS "lastError", place, task, moment
		FROM plugin_tingbok_archive.upload ORDER BY created_at, id`) as unknown as Upload[];

let seenJobs = 0;
/** Runs the jobs queued since the last time, and those they queue in turn. What is not due yet stays. */
async function work() {
	for (;;) {
		const due = host.enqueued
			.slice(seenJobs)
			.filter(({ name }) => name.startsWith(`${ID}/`));
		seenJobs = host.enqueued.length;
		if (due.length === 0) return;
		for (const { name, payload } of due) {
			await host.runJob(ID, name.slice(ID.length + 1), payload);
		}
	}
}
/** Lets the time come for the next attempt of every file. */
async function nextAttempt() {
	const waiting = (await uploads()).filter(({ state }) => state === "queued");
	const at = waiting.map(({ dueAt }) => dueAt).toSorted()[0];
	if (at === undefined) return false;
	const due = Temporal.Instant.from(at);
	if (Temporal.Instant.compare(due, clock.now()) > 0) {
		clock.advance(clock.now().until(due));
	}
	for (const { id } of waiting) await host.runJob(ID, "send", { id });
	await work();
	return true;
}
async function allAttempts() {
	while (await nextAttempt());
}

type Form = Parameters<
	typeof declared.saveTarget.input extends v.GenericSchema<infer I>
		? (input: I) => void
		: never
>[0];
const FORM: Form = {
	name: "Cloud",
	kind: "webdav",
	address: dav.url,
	login: "archive",
	secret: "secret",
	version: "public",
	correction: "keep",
	folder: "{type}/{year}",
	file: "{date} {type}",
	tags: [],
	correspondent: "",
	documentType: "",
};
const PAPERLESS: Partial<Form> = {
	kind: "paperless",
	address: paperless.url,
	file: "{type}, {date}",
	tags: ["{type}", "", "{year}"],
	correspondent: "Club",
	documentType: "Minutes",
};
const idOf = async (name: string) =>
	(await call(ADMIN, "targets")).find((entry) => entry.name === name)!.id;
async function targetNamed(name: string, form: Partial<Form> = {}) {
	expect(await call(ADMIN, "saveTarget", { ...FORM, ...form, name })).toEqual(
		{},
	);
	return idOf(name);
}
const subscribe = (targets: Subscription[], typeId = "board") =>
	call(ADMIN, "saveTypeSettings", { typeId, targets });

async function fire(point: string, payload: object, on = host) {
	await on
		.db(ID)
		.transaction((tx) =>
			on.hooks.run(point as never, payload as never, { tx } as never),
		);
	for (let round = 0; round < 3; round += 1) await on.deliverEvents();
}
/** An event of another plugin, as its outbox holds it. */
async function emitted(name: string, payload: object) {
	const schema = `plugin_${name.split("/")[0]!.replace(":", "_")}`;
	await host.admin`INSERT INTO ${host.admin(schema)}._outbox (name, payload) VALUES (${name}, ${host.admin.json(payload as never)})`;
	for (let round = 0; round < 3; round += 1) await host.deliverEvents();
}

type Protocol = TestProtocol & { slug: string; typeId: string };
const pdf = (text: string) => new TextEncoder().encode(`%PDF ${text}`);
let counter = 0;
const draft = (more: Partial<TestProtocol> = {}): Protocol => {
	counter += 1;
	const found: Protocol = {
		id: randomUUID(),
		slug: `bd-${counter}`,
		typeId: "board",
		date: "2027-01-05",
		publicText: "Public",
		internalText: "Public",
		...more,
	};
	protocols.push(found);
	return found;
};
/** Publishes a protocol, for the first time or again, without telling anybody. */
function release(found: Protocol) {
	clock.advance({ seconds: 1 });
	const internal = found.internalText !== found.publicText;
	found.publishedAt = clock.now().toString();
	found.pdfs = {
		public: pdf(`public ${randomUUID()}`),
		...(internal ? { internal: pdf(`internal ${randomUUID()}`) } : {}),
	};
	return found;
}
const about = ({ id, typeId }: Protocol) => ({ protocolId: id, typeId });
async function publish(found: Protocol) {
	release(found);
	await fire("protocol.publish", about(found));
	await work();
	return found;
}
const published = (more: Partial<TestProtocol> = {}) => publish(draft(more));
const text = (bytes?: Uint8Array) => Buffer.from(bytes ?? []).toString();
const paths = () => [...dav.files.keys()].toSorted();
const panel = async (found: Protocol) =>
	(await call(EDITOR, "panel", { protocolId: found.id })).targets;

beforeEach(async () => {
	await host.admin`DELETE FROM plugin_tingbok_archive.target`;
	for (const typeId of ["board", "club", "blank"]) await subscribe([], typeId);
	seenJobs = host.enqueued.length;
	protocols.length = 0;
	dav.files.clear();
	dav.folders.clear();
	dav.folders.add("/dav/");
	for (const service of [dav, paperless]) {
		service.requests.length = 0;
		service.answers.length = 0;
	}
	paperless.documents.clear();
	paperless.trash.length = 0;
	mails.length = 0;
	mailWorks = true;
	clock.advance({ seconds: 1 });
});

describe("the targets", () => {
	it("keep their secret to themselves", async () => {
		const id = await targetNamed("Cloud", { secret: "hunter2" });
		expect(await call(ADMIN, "targets")).toEqual([
			{
				id,
				...{ name: "Cloud", kind: "webdav", address: dav.url },
				...{ login: "archive", version: "public", correction: "keep" },
				...{ folder: "{type}/{year}", file: "{date} {type}", tags: [] },
				...{ correspondent: "", documentType: "", waiting: 0, failed: 0 },
			},
		]);
		expect((await targetRow()).secret).not.toContain("hunter2");
		const audits =
			await host.admin`SELECT action, subject, data FROM plugin_tingbok_archive._audit`;
		expect(audits.at(-1)).toMatchObject({
			action: "target.created",
			subject: id,
			data: { name: "Cloud", newSecret: true },
		});
		expect(JSON.stringify(audits)).not.toContain("hunter2");
	});

	it("keep only what their service has", async () => {
		await targetNamed("Papers", { ...PAPERLESS, login: "x", folder: "y" });
		expect(await targetRow()).toMatchObject({
			login: "",
			folder: "",
			tags: ["{type}", "{year}"],
			correspondent: "Club",
		});
		await host.admin`DELETE FROM plugin_tingbok_archive.target`;
		await targetNamed("Cloud", { tags: ["a"], correspondent: "b" });
		expect(await targetRow()).toMatchObject({
			login: "archive",
			tags: [],
			correspondent: "",
		});
	});

	it("say what is wrong with them", async () => {
		const id = await targetNamed("Cloud");
		await targetNamed("Other");
		const save = async (form: Partial<Form>) =>
			(await call(ADMIN, "saveTarget", { ...FORM, ...form })).problem;
		expect(await save({ name: "" })).toBe("name");
		expect(await save({ name: "Other" })).toBe("name-taken");
		expect(await save({ name: "New", address: "cloud" })).toBe("address");
		expect(await save({ name: "New", secret: "" })).toBe("secret");
		expect(await save({ name: "New", file: "" })).toBe("pattern");
		expect(await save({ name: "New", folder: "{what}" })).toBe("pattern");
		expect(await save({ id: "gone" })).toBe("gone");
		expect(await save({ id, secret: "" })).toBeUndefined();
		for (let count = 2; count < TARGETS_MAX; count += 1) {
			await targetNamed(`Target ${count}`);
		}
		expect(await save({ name: "New" })).toBe("too-many");
		expect(await save({ id })).toBeUndefined();
	});

	it("keep the stored secret for their own address only", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		const found = await published();
		const change = async (form: Partial<Form>) =>
			(await call(ADMIN, "saveTarget", { ...FORM, id, secret: "", ...form }))
				.problem;
		const { secret } = await targetRow();
		expect(await change({ name: "Archive" })).toBeUndefined();
		expect((await targetRow()).secret).toBe(secret);
		expect(await uploads()).toHaveLength(1);
		expect(await change({ address: `${dav.url}other/` })).toBe("secret");
		expect(await change({ kind: "paperless" })).toBe("secret");
		// In another place there is nothing yet.
		expect(
			await change({ address: `${dav.url}other/`, secret: "secret" }),
		).toBeUndefined();
		expect(await uploads()).toEqual([]);
		expect((await panel(found))[0]).not.toHaveProperty("state");
	});

	it("can be tested", async () => {
		const id = await targetNamed("Cloud");
		expect(await call(ADMIN, "testTarget", { id })).toEqual({});
		dav.answers.push({ status: 401 });
		expect(await call(ADMIN, "testTarget", { id })).toEqual({
			problem: "status-401",
		});
		expect(await call(ADMIN, "testTarget", { id: "gone" })).toEqual({
			problem: "gone",
		});
	});

	it("can be removed, and what they hold stays", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		await published();
		expect(await call(ADMIN, "removeTarget", { id })).toEqual({
			removed: true,
		});
		expect(await call(ADMIN, "removeTarget", { id })).toEqual({
			removed: false,
		});
		expect(await uploads()).toEqual([]);
		expect(paths()).toHaveLength(1);
		const { targets, choices } = await call(ADMIN, "typeSettings", {
			typeId: "board",
		});
		expect([targets, choices]).toEqual([[], []]);
	});
});

describe("a published protocol", () => {
	it("is filed in the folder, only with its public version", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		const found = await published({ internalText: "Public and internal" });
		expect(paths()).toEqual(["/dav/Board/2027/2027-01-05 Board.pdf"]);
		expect(text([...dav.files.values()][0])).toBe(text(found.pdfs!.public));
		expect(await panel(found)).toEqual([
			{
				...{ id, name: "Cloud", moment: "published", isReached: true },
				...{ state: "sent", sentAt: "2027-01-05T13:00" },
			},
		]);
		// An event that is delivered twice.
		await fire("protocol.publish", about(found));
		await work();
		expect(await uploads()).toHaveLength(1);
		expect(dav.files.size).toBe(1);
	});

	it("is filed with its internal parts only where an administrator said so", async () => {
		const id = await targetNamed("Cloud", { version: "complete" });
		await subscribe([{ target: id, moment: "published" }]);
		const found = await published({ internalText: "Public and internal" });
		const plain = await published();
		expect([...dav.files.values()].map(text)).toEqual([
			text(found.pdfs!.internal),
			text(plain.pdfs!.public),
		]);
		// Two protocols of one day do not share a name.
		expect(paths()).toEqual([
			`/dav/Board/2027/2027-01-05 Board (${plain.slug}).pdf`,
			"/dav/Board/2027/2027-01-05 Board.pdf",
		]);
	});

	it("finds a name of its own even when two are taken", async () => {
		const id = await targetNamed("Cloud", { folder: "" });
		await subscribe([{ target: id, moment: "published" }]);
		const found = draft();
		const name = "2027-01-05 Board";
		for (const [other, base] of [
			["a", name],
			["b", `${name} (${found.slug})`],
		]) {
			await host.admin`INSERT INTO plugin_tingbok_archive.entry (target_id, protocol_id, base) VALUES (${id}, ${other!}, ${base!})`;
		}
		await publish(found);
		expect(paths()).toEqual([`/dav/${name} (${found.slug}, ${found.id}).pdf`]);
	});

	it("is filed again after a correction, beside the first or in its place", async () => {
		const keeps = await targetNamed("Keeps");
		const replaces = await targetNamed("Replaces", {
			correction: "replace",
			folder: "current",
		});
		await subscribe([
			{ target: keeps, moment: "published" },
			{ target: replaces, moment: "published" },
		]);
		const found = await published();
		const first = text(found.pdfs!.public);
		await publish(found);
		const second = text(found.pdfs!.public);
		expect(
			Object.fromEntries(
				[...dav.files].map(([path, bytes]) => [path, text(bytes)]),
			),
		).toEqual({
			"/dav/Board/2027/2027-01-05 Board.pdf": first,
			"/dav/Board/2027/2027-01-05 Board v2.pdf": second,
			"/dav/current/2027-01-05 Board.pdf": second,
		});
	});

	it("becomes a document in Paperless-ngx", async () => {
		const id = await targetNamed("Papers", PAPERLESS);
		await subscribe([{ target: id, moment: "published" }]);
		const found = await published();
		expect((await uploads())[0]).toMatchObject({
			state: "queued",
			lastError: "processing",
		});
		await allAttempts();
		const [document] = [...paperless.documents.values()];
		expect(document!.fields).toMatchObject({
			title: ["Board, 2027-01-05"],
			created: ["2027-01-05"],
			tags: ["1", "2"],
		});
		expect(paperless.names["tags"]).toEqual(["Board", "2027"]);
		expect(await panel(found)).toMatchObject([{ state: "sent" }]);
		await publish(found);
		await allAttempts();
		expect(paperless.documents.size).toBe(1);
		expect(document!.versions.map(({ label }) => label)).toEqual([
			undefined,
			"v2",
		]);
	});

	it("falls back to the protocol's name for an empty title", async () => {
		const id = await targetNamed("Papers", { ...PAPERLESS, file: "{type}" });
		await subscribe([{ target: id, moment: "published" }], "blank");
		const found = await published({ typeId: "blank" });
		await allAttempts();
		expect([...paperless.documents.values()][0]!.fields["title"]).toEqual([
			found.slug,
		]);
	});

	it("is not filed without a target, or when its stored PDF is missing", async () => {
		await published();
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		await published({ typeId: "club" });
		await fire("protocol.publish", { protocolId: "gone", typeId: "board" });
		const found = release(draft());
		found.pdfs = {};
		await fire("protocol.publish", about(found));
		await work();
		expect(await uploads()).toEqual([]);
		expect(dav.requests).toEqual([]);
	});

	it("is not sent any more once it is withdrawn or deleted", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		const sent = await published();
		dav.answers.push({ status: 500 }, { status: 500 }, { status: 500 });
		const waiting = await published();
		expect(await uploads()).toHaveLength(2);
		// Withdrawn, but published again when the event arrives.
		await fire("protocol.unpublish", about(waiting));
		expect(await uploads()).toHaveLength(2);
		for (const found of [sent, waiting]) {
			delete found.publishedAt;
			await fire("protocol.unpublish", about(found));
		}
		expect(await uploads()).toMatchObject([
			{ protocolId: sent.id, state: "sent" },
		]);
		protocols.length = 0;
		await fire("protocol.unpublish", about(sent));
		await fire("protocol.delete", about(sent));
		expect(await uploads()).toEqual([]);
		expect(dav.files.size).toBe(1);
	});

	it("is not sent as it was before, when it changes while it waits", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		dav.answers.push({ status: 500 }, { status: 500 }, { status: 500 });
		const found = await published();
		release(found);
		// The event of the new publication is still on its way.
		await nextAttempt();
		expect(await uploads()).toEqual([]);
		dav.answers.push({ status: 500 }, { status: 500 }, { status: 500 });
		await fire("protocol.publish", about(found));
		await work();
		expect(await uploads()).toHaveLength(1);
		await publish(found);
		expect(await uploads()).toMatchObject([{ state: "sent" }]);
		expect([...dav.files.values()].map(text)).toEqual([
			text(found.pdfs!.public),
		]);
		protocols.length = 0;
		await host.admin`UPDATE plugin_tingbok_archive.upload SET state = 'queued', attempts = 0`;
		await nextAttempt();
		expect(await uploads()).toEqual([]);
	});
});

describe("the moment", () => {
	it("can be the approval", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "approved" }]);
		const found = await published();
		expect(await panel(found)).toMatchObject([
			{ moment: "approved", isReached: false },
		]);
		const changed = async (approval: { state: string; stale?: boolean }) => {
			approvals[found.id] = approval;
			await emitted("builtin:meetings/protocol.approval-changed", {
				protocolId: found.id,
				state: approval.state,
			});
			await work();
		};
		await changed({ state: "unapproved" });
		await changed({ state: "approved", stale: true });
		expect(await uploads()).toEqual([]);
		await changed({ state: "approved" });
		expect(text([...dav.files.values()][0])).toBe(text(found.pdfs!.public));
	});

	it("can be the last signature, with the signed PDF", async () => {
		const id = await targetNamed("Cloud", { version: "complete" });
		await subscribe([{ target: id, moment: "signed" }]);
		const found = await published({ internalText: "Public and internal" });
		expect(await uploads()).toEqual([]);
		signedFiles[found.id] = {
			public: pdf("signed public"),
			internal: pdf("signed internal"),
		};
		await emitted("tingbok:signatures/protocol.signed", about(found));
		await work();
		expect([...dav.files.values()].map(text)).toEqual(["%PDF signed internal"]);
		const missing = await published();
		signedFiles[missing.id] = {};
		await emitted("tingbok:signatures/protocol.signed", about(missing));
		expect(await uploads()).toHaveLength(1);
	});

	it("is one that the plugins which run can tell", async () => {
		const moments = async (on: TestHost) =>
			(await callOn(on, ADMIN, "typeSettings", { typeId: "board" })).moments;
		expect(await moments(host)).toEqual([
			"published",
			"approved",
			"signed",
		] satisfies Moment[]);
	});
});

describe("a target that does not work", () => {
	/** Lets every request fail. */
	const breakDav = () => {
		for (let count = 0; count < 200; count += 1) {
			dav.answers.push({ status: 401 });
		}
	};

	it("is tried nine times, and the administrators get one mail", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		breakDav();
		const found = await published();
		expect((await uploads())[0]).toMatchObject({
			state: "queued",
			attempts: 1,
			lastError: "status-401",
		});
		await published();
		await allAttempts();
		expect(await uploads()).toMatchObject([
			{ state: "failed", attempts: ATTEMPTS_MAX },
			{ state: "failed", attempts: ATTEMPTS_MAX },
		]);
		expect(
			mails.map(({ to, locale, subject }) => [to, locale, subject]),
		).toEqual([
			["admin@example.org", "en", "The archive “Cloud” takes no files"],
			["second@example.org", "de", "Das Archiv „Cloud“ nimmt keine Dateien an"],
		]);
		expect(mails[0]!.text).toContain(`${BASE}/admin/plugins`);
		expect(await panel(found)).toMatchObject([
			{ state: "failed", lastError: "status-401" },
		]);
		expect(await call(ADMIN, "targets")).toMatchObject([
			{ waiting: 0, failed: 2 },
		]);
		const files = await call(ADMIN, "unsent");
		expect(files).toHaveLength(2);
		expect(files[1]).toMatchObject({
			target: "Cloud",
			protocol: { slug: found.slug, type: "Board", date: "2027-01-05" },
			state: "failed",
			attempts: ATTEMPTS_MAX,
			lastError: "status-401",
		});

		// Repaired: everything is sent, and the next failure is told again.
		dav.answers.length = 0;
		expect(await call(ADMIN, "retry", { id })).toEqual({ queued: 2 });
		expect(await call(ADMIN, "targets")).toMatchObject([
			{ waiting: 2, failed: 0 },
		]);
		await allAttempts();
		expect(await call(ADMIN, "unsent")).toEqual([]);
		expect(dav.files.size).toBe(2);
		expect(await targetRow()).toMatchObject({
			isFailing: false,
			recoveries: 1,
		});
		breakDav();
		await published();
		await allAttempts();
		expect(mails).toHaveLength(4);
	});

	it("is only shown when no mail can be sent", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		mailWorks = false;
		breakDav();
		await published();
		await allAttempts();
		expect(mails).toEqual([]);
		expect((await targetRow()).isFailing).toBe(true);
		protocols.length = 0;
		expect((await call(ADMIN, "unsent"))[0]).not.toHaveProperty("protocol");
	});

	it("can ask for more time, and Paperless-ngx can take too long", async () => {
		expect([1, 2, 5, 8].map((attempt) => pauseAfter(attempt))).toEqual([
			30, 60, 480, 3600,
		]);
		expect(pauseAfter(1, 90.5)).toBe(91);
		const id = await targetNamed("Cloud", { folder: "" });
		await subscribe([{ target: id, moment: "published" }]);
		dav.answers.push({ status: 503, headers: { "retry-after": "600" } });
		await published();
		const [row] = await uploads();
		expect(
			clock.now().until(Temporal.Instant.from(row!.dueAt)).total("seconds"),
		).toBe(600);
	});

	it("is left to one of two instances, and goes on when that one stops", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		const found = release(draft());
		await fire("protocol.publish", about(found));
		const [row] = await uploads();
		await Promise.all(
			[1, 2].map(() => host.runJob(ID, "send", { id: row!.id })),
		);
		expect(await uploads()).toMatchObject([{ state: "sent", attempts: 1 }]);
		expect(dav.requests.filter((line) => line.startsWith("PUT"))).toHaveLength(
			1,
		);
		// The first attempt ended without a word, after its file had arrived.
		await host.admin`UPDATE plugin_tingbok_archive.upload SET state = 'queued', place = NULL`;
		await nextAttempt();
		expect(await uploads()).toMatchObject([{ state: "sent", attempts: 2 }]);
		expect(dav.files.size).toBe(1);
	});

	it("does not write down a file that is no longer its own", async () => {
		const id = await targetNamed("Cloud");
		await subscribe([{ target: id, moment: "published" }]);
		const found = release(draft());
		await fire("protocol.publish", about(found));
		const [row] = await uploads();
		// While this attempt is on its way, a later one has begun.
		const slow = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (_url, init) => {
				await host.admin`UPDATE plugin_tingbok_archive.upload SET attempts = 5`;
				return new Response(null, {
					status: init?.method === "GET" ? 404 : 201,
				});
			});
		await host.runJob(ID, "send", { id: row!.id });
		slow.mockRestore();
		expect(await uploads()).toMatchObject([{ state: "queued", attempts: 5 }]);
	});
});

describe("a meeting type", () => {
	it("chooses each target once, and only one that exists", async () => {
		const id = await targetNamed("Cloud", { version: "complete" });
		const row = { target: id, moment: "published" as const };
		expect(await subscribe([row, row])).toEqual({ saved: false, missing: 0 });
		expect(await subscribe([{ ...row, target: "gone" }])).toEqual({
			saved: false,
			missing: 0,
		});
		expect(await subscribe([row])).toEqual({ saved: true, missing: 0 });
		expect(await call(ADMIN, "typeSettings", { typeId: "board" })).toEqual({
			choices: [{ id, name: "Cloud", version: "complete" }],
			moments: ["published", "approved", "signed"],
			targets: [row],
			missing: 0,
		});
	});

	it("can send its earlier protocols, each of them once", async () => {
		const earlier = Array.from({ length: 101 }, () => release(draft()));
		draft();
		release(draft({ typeId: "club" }));
		const id = await targetNamed("Cloud", { file: "{protocol}" });
		expect(await subscribe([{ target: id, moment: "published" }])).toEqual({
			saved: true,
			missing: 101,
		});
		// Nothing goes out by itself.
		await work();
		expect(await uploads()).toEqual([]);
		await publish(earlier[0]!);
		expect(await call(ADMIN, "sendEarlier", { typeId: "board" })).toEqual({
			missing: 100,
		});
		await work();
		expect(dav.files.size).toBe(101);
		expect(await call(ADMIN, "sendEarlier", { typeId: "board" })).toEqual({
			missing: 0,
		});
		// Later the type waits for the approval: the files are the same.
		approvals[earlier[1]!.id] = { state: "approved" };
		expect(await subscribe([{ target: id, moment: "approved" }])).toEqual({
			saved: true,
			missing: 0,
		});
		// The signed files are others.
		signedFiles[earlier[1]!.id] = { public: pdf("signed") };
		expect(await subscribe([{ target: id, moment: "signed" }])).toEqual({
			saved: true,
			missing: 1,
		});
	});
});

describe("an editor", () => {
	it("can send a protocol again, which puts back what is missing", async () => {
		const id = await targetNamed("Cloud", { version: "complete" });
		const found = release(draft({ internalText: "Public and internal" }));
		const send = async () => {
			const answer = await call(EDITOR, "send", { protocolId: found.id });
			await work();
			clock.advance({ seconds: 10 });
			await allAttempts();
			return answer;
		};
		expect(await send()).toEqual({ queued: 0 });
		expect(await panel(found)).toEqual([]);
		await subscribe([{ target: id, moment: "published" }]);
		expect(await send()).toEqual({ queued: 1 });
		expect(await send()).toEqual({ queued: 1 });
		expect(dav.files.size).toBe(1);
		dav.files.clear();
		expect(await send()).toEqual({ queued: 1 });
		expect([...dav.files.values()].map(text)).toEqual([
			text(found.pdfs!.internal),
		]);
		expect(await uploads()).toHaveLength(1);
		expect(await call(EDITOR, "send", { protocolId: "gone" })).toEqual({
			queued: 0,
		});
		delete found.publishedAt;
		expect(await panel(found)).toEqual([]);
	});
});

it("works without the plugins it can do without", async () => {
	const alone = await createTestHost({
		plugins: [plugin],
		...options,
	} as never);
	try {
		const settings = await callOn(alone, ADMIN, "typeSettings", {
			typeId: "board",
		});
		expect(settings.moments).toEqual(["published"]);
		const found = release(draft());
		expect(
			await callOn(alone, ADMIN, "saveTarget", { ...FORM, name: "Alone" }),
		).toEqual({});
		const [entry] = await callOn(alone, ADMIN, "targets");
		// Chosen while the other plugins still ran.
		for (const moment of ["approved", "signed"] as const) {
			await callOn(alone, ADMIN, "saveTypeSettings", {
				typeId: "board",
				targets: [{ target: entry!.id, moment }],
			});
			expect(
				await callOn(alone, ADMIN, "send", { protocolId: found.id }),
			).toEqual({ queued: 0 });
		}
		await callOn(alone, ADMIN, "saveTypeSettings", {
			typeId: "board",
			targets: [{ target: entry!.id, moment: "published" }],
		});
		for (let count = 0; count < 60; count += 1) {
			dav.answers.push({ status: 500 });
		}
		await fire("protocol.publish", about(found), alone);
		const [row] = await alone.admin`
			UPDATE plugin_tingbok_archive.upload SET attempts = ${ATTEMPTS_MAX - 1} RETURNING id`;
		await alone.runJob(ID, "send", { id: row!["id"] });
		expect(await callOn(alone, ADMIN, "targets")).toMatchObject([
			{ failed: 1 },
		]);
		expect(mails).toEqual([]);
	} finally {
		await alone.close();
	}
});
