/*
 * The attachments of protocols for a plugin (`ctx.attachments`) against PostgreSQL and a local storage directory:
 * what each reader gets, who may change them, and what the audit log says.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { Temporal } from "#lib/time/temporal.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { startBus, stopBus } from "../bus/index.ts";
import { db, startDatabase, stopDatabase, transaction } from "../db/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	auditLog,
	meetingType,
	protocolAttachment,
	storedFile,
	user,
} from "../db/schema/index.ts";
import { startJobs, stopJobs } from "../jobs/index.ts";
import { replaceAccessLists } from "../meeting-types/admin.ts";
import {
	loadPolicy,
	startPermissions,
	stopPermissions,
} from "../permissions/index.ts";
import type { Actor } from "../permissions/types.ts";
import { createProtocol } from "../protocols/create.ts";
import { startStorage, stopStorage } from "../storage/index.ts";
import { attachmentDeps } from "./index.ts";
import {
	type PluginAttachmentDeps,
	pluginAttachments,
} from "./plugin-attachments.ts";

const database = await useTestDatabase();
const config = configFor(database);
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));
vi.mock("$app/server", () => import("../../../../tests/helpers/app-server.ts"));
const state = vi.hoisted(() => ({ config: undefined as never }));
state.config = config as never;

useLocale("en");

const silent = { info() {}, warn() {}, error() {}, fatal() {} };
const MISSING = "00000000-0000-4000-8000-000000000000";
const EDITOR = "00000000-0000-4000-8000-0000000000e1";
const person = (group: string, id = `user-${group}`): Actor => ({
	kind: "user",
	id,
	groups: new Set([group]),
});
const editor = person("editors", EDITOR);
const SYSTEM: Actor = { kind: "system" };
const ANONYMOUS: Actor = { kind: "anonymous" };

const demand = vi.fn<PluginAttachmentDeps["demand"]>();

/** `ctx.attachments` of a plugin whose code acts for `actor`. */
const as = (actor: Actor, over: Partial<PluginAttachmentDeps> = {}) =>
	pluginAttachments(() => ({
		...attachmentDeps(),
		pluginId: "example:files",
		loadPolicy,
		actor: () => actor,
		demand,
		...over,
	}));

const encode = (text: string) => new TextEncoder().encode(text);
const file = (protocolId: string, name: string, over = {}) => ({
	protocolId,
	name,
	access: "public" as const,
	mime: "text/plain",
	body: encode(`content of ${name}`),
	...over,
});
const codeOf = (promise: Promise<unknown>): Promise<unknown> =>
	promise.then(
		() => "no refusal",
		(error: { body?: { code?: string } }) => error.body?.code ?? error,
	);
const freeze = (id: string) =>
	// raw-sql: freezes the protocol, as publishing would.
	database.sql`UPDATE protocol SET status = 'published', drafted_at = now(), published_at = now(), published_markdown = 'x', published_markdown_public = 'x' WHERE id = ${id}`;

let typeId = "";
let days = 0;
async function newProtocol(): Promise<string> {
	days += 1;
	const { id } = await transaction((tx) =>
		createProtocol(
			tx,
			{
				typeId,
				date: Temporal.PlainDate.from("2026-01-01").add({ days }),
				startNow: false,
			},
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	return id;
}

/** A protocol with a public and an internal attachment, and their ids. */
async function withFiles() {
	const id = await newProtocol();
	const open = await as(SYSTEM).add(file(id, "b-open.txt"));
	const secret = await as(SYSTEM).add(
		file(id, "a-secret.txt", { access: "internal" }),
	);
	return { id, open, secret };
}

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
	startPermissions(config);
	await db().insert(user).values({
		id: EDITOR,
		name: "Edith",
		email: "edith@example.org",
		locale: "en",
	});
	const [type] = await db()
		.insert(meetingType)
		.values({ name: "Board", shortName: "Board", anonymousRead: true })
		.returning({ id: meetingType.id });
	typeId = type!.id;
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			typeId,
			{
				public: ["members"],
				internal: ["readers"],
				editorial: ["editors"],
				manage: [],
			},
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
});
afterAll(async () => {
	stopPermissions();
	stopStorage();
	await stopJobs();
	await stopBus();
	await stopDatabase();
});

describe("reading the attachments of a protocol", () => {
	it("lists what each reader may download, by name", async () => {
		const { id, open, secret } = await withFiles();
		expect(await as(SYSTEM).list(id)).toEqual([secret, open]);
		expect(open).toEqual({
			id: expect.any(String) as string,
			name: "b-open.txt",
			access: "public",
			mime: "text/plain",
			size: 21,
		});
		expect(await as(person("readers")).list(id)).toEqual([secret, open]);
		expect(await as(person("members")).list(id)).toEqual([open]);
		expect(await as(person("others")).list(id)).toEqual([]);
		expect(await as(ANONYMOUS).list(id)).toEqual([]);
		await freeze(id);
		expect(await as(ANONYMOUS).list(id)).toEqual([open]);
	});

	it("streams an attachment to who may download it", async () => {
		const { id, open, secret } = await withFiles();
		const { body, ...info } = (await as(person("members")).read(id, open.id))!;
		expect(info).toEqual(open);
		expect(await new Response(body).text()).toBe("content of b-open.txt");
		expect(await as(person("members")).read(id, secret.id)).toBeUndefined();
		expect(await as(person("others")).read(id, open.id)).toBeUndefined();
		const internal = await as(person("readers")).read(id, secret.id);
		expect(await new Response(internal!.body).text()).toBe(
			"content of a-secret.txt",
		);
	});

	it("has nothing for a protocol or an attachment that does not exist", async () => {
		const { id, open } = await withFiles();
		const other = await newProtocol();
		const files = as(SYSTEM);
		for (const missing of [MISSING, "no id"]) {
			expect(await files.list(missing)).toEqual([]);
			expect(await files.read(missing, open.id)).toBeUndefined();
			expect(await files.read(id, missing)).toBeUndefined();
		}
		expect(await files.read(other, open.id)).toBeUndefined();
	});

	it("has nothing for a file that is gone, and passes on what the storage cannot serve", async () => {
		const { id, open, secret } = await withFiles();
		const row = (await db().query.protocolAttachment.findFirst({
			where: { id: open.id },
			with: { file: true },
		}))!;
		await attachmentDeps().files.storage.delete(row.file.storageKey);
		expect(await as(SYSTEM).read(id, open.id)).toBeUndefined();
		const { files } = attachmentDeps();
		const broken = as(SYSTEM, {
			files: {
				...files,
				storage: {
					...files.storage,
					get: () => Promise.reject(new Error("disk on fire")),
				},
			},
		});
		await expect(broken.read(id, secret.id)).rejects.toThrow("disk on fire");
		const secretRow = (await db().query.protocolAttachment.findFirst({
			where: { id: secret.id },
		}))!;
		await db()
			.update(storedFile)
			.set({ state: "deleting" })
			.where(eq(storedFile.id, secretRow.fileId));
		expect(await as(SYSTEM).read(id, secret.id)).toBeUndefined();
	});
});

describe("changing the attachments of a protocol", () => {
	const auditOf = async (protocolId: string) =>
		(await db().select().from(auditLog))
			.filter(
				(entry) =>
					entry.targetId === protocolId &&
					entry.action.startsWith("core:attachment."),
			)
			.map(({ action, actorKind, actorId, metadata }) => ({
				action,
				actorKind,
				actorId,
				metadata,
			}));

	it("adds and removes one for a user, whom the audit log names with the plugin", async () => {
		const id = await newProtocol();
		const added = await as(editor).add(file(id, "notes.txt"));
		const row = await db().query.protocolAttachment.findFirst({
			where: { id: added.id },
		});
		expect(row).toMatchObject({ uploadedBy: EDITOR, protocolId: id });
		expect(await as(editor).remove(id, added.id)).toBe(true);
		expect(await as(editor).remove(id, added.id)).toBe(false);
		expect(await as(editor).remove(id, "no id")).toBe(false);
		const entries = await auditOf(id);
		expect(entries.map(({ action }) => action).sort()).toEqual([
			"core:attachment.deleted",
			"core:attachment.uploaded",
		]);
		for (const entry of entries) {
			expect(entry).toMatchObject({ actorKind: "user", actorId: EDITOR });
			expect(JSON.stringify(entry.metadata)).toContain("example:files");
		}
	});

	it("asks for the declaration and names the plugin when it acts by itself", async () => {
		const id = await newProtocol();
		demand.mockClear();
		const added = await as(SYSTEM).add(file(id, "import.txt"));
		await as(SYSTEM).remove(id, added.id);
		expect(demand.mock.calls).toEqual([
			["attachments", SYSTEM],
			["attachments", SYSTEM],
		]);
		for (const entry of await auditOf(id)) {
			expect(entry).toMatchObject({
				actorKind: "plugin",
				actorId: "example:files",
			});
		}
		demand.mockImplementationOnce(() => {
			throw new Error("not declared");
		});
		await expect(as(SYSTEM).add(file(id, "import.txt"))).rejects.toThrow(
			"not declared",
		);
		expect(await as(SYSTEM).list(id)).toEqual([]);
	});

	it("refuses who may not upload", async () => {
		const { id, open } = await withFiles();
		for (const [actor, code] of [
			[person("readers"), "forbidden"],
			[ANONYMOUS, "unauthenticated"],
		] as const) {
			expect(await codeOf(as(actor).add(file(id, "x.txt")))).toBe(code);
			expect(await codeOf(as(actor).remove(id, open.id))).toBe(code);
		}
		expect(await as(SYSTEM).list(id)).toHaveLength(2);
	});

	it("refuses a missing protocol, and a published one also at system level", async () => {
		const { id, open } = await withFiles();
		for (const missing of [MISSING, "no id"]) {
			expect(await codeOf(as(SYSTEM).add(file(missing, "x.txt")))).toBe(
				"protocol-not-found",
			);
		}
		await freeze(id);
		expect(await codeOf(as(SYSTEM).add(file(id, "x.txt")))).toBe(
			"protocol-read-only",
		);
		expect(await codeOf(as(SYSTEM).remove(id, open.id))).toBe(
			"protocol-read-only",
		);
	});

	it("takes a stream, and another name when the name is taken", async () => {
		const id = await newProtocol();
		await as(SYSTEM).add(file(id, "scan.txt"));
		expect(await codeOf(as(SYSTEM).add(file(id, "Scan.txt")))).toBe(
			"attachment-name-taken",
		);
		const second = await as(SYSTEM).add(
			file(id, "scan.txt", {
				renameIfTaken: true,
				body: new Blob(["one ", "two"]).stream(),
			}),
		);
		expect(second.name).toBe("scan-2.txt");
		const { body } = (await as(SYSTEM).read(id, second.id))!;
		expect(await new Response(body).text()).toBe("one two");
	});

	it("holds the admin's limits, and says why it refuses", async () => {
		const id = await newProtocol();
		const refusal = (over: object) =>
			codeOf(as(SYSTEM).add(file(id, "x.png", over)));
		expect(await refusal({ mime: "application/x-msdownload" })).toBe(
			"attachment-type-not-allowed",
		);
		expect(await refusal({ mime: "image/png" })).toBe(
			"attachment-type-not-allowed",
		);
		expect(await refusal({ name: "../x" })).toBe("attachment-invalid-name");
		expect(await db().$count(protocolAttachment)).toBeGreaterThan(0);
		expect(await as(SYSTEM).list(id)).toEqual([]);
	});

	it("passes a failure that is no refusal on", async () => {
		const id = await newProtocol();
		const failing = async function* () {
			yield encode("x");
			throw new Error("connection lost");
		};
		await expect(
			as(SYSTEM).add(file(id, "x.txt", { body: failing() })),
		).rejects.toThrow("connection lost");
	});
});
