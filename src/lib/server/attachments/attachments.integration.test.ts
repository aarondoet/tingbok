/*
 * Attachments end to end against PostgreSQL and a local storage directory: the upload route, the
 * download route with its access rules and headers, removal, the limits form and the admin page, and
 * the crash and refusal paths of the upload.
 */
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../../tests/helpers/remote-functions.ts";
import { load as loadAdmin } from "../../../routes/(app)/admin/attachments/+page.server.ts";
import { load as loadPage } from "../../../routes/(app)/protocols/[slug]/+page.server.ts";
import { GET } from "../../../routes/(app)/protocols/[slug]/attachments/[name]/+server.ts";
import { POST } from "../../../routes/(app)/protocols/[slug]/attachments/+server.ts";
import { remove, saveLimits } from "../../remote/attachments.remote.ts";
import { startBus, stopBus } from "../bus/index.ts";
import { db, startDatabase, stopDatabase, transaction } from "../db/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	meetingType,
	protocolAttachment,
	storedFile,
	user,
} from "../db/schema/index.ts";
import { replaceAccessLists } from "../meeting-types/admin.ts";
import { startPermissions, stopPermissions } from "../permissions/index.ts";
import { createProtocol } from "../protocols/create.ts";
import { startStorage, stopStorage } from "../storage/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { eq } from "drizzle-orm";
import {
	attachmentDeps,
	deleteAttachment,
	findAttachment,
	listAttachments,
	uploadAttachment,
} from "./index.ts";
import { startJobs, stopJobs } from "../jobs/index.ts";
import { attachmentPolicy } from "./settings.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";

const database = await useTestDatabase();
const config = configFor(database);
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));
vi.mock("$app/server", () => import("../../../../tests/helpers/app-server.ts"));
const state = vi.hoisted(() => ({ config: undefined as never }));
state.config = config as never;

useLocale("en");

const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};
const person = (id: string, name: string, groups: string[]) =>
	({
		user: {
			id,
			name,
			email: `${name.toLowerCase()}@example.org`,
			locale: "en",
			groups: new Set(groups),
		},
		session: { id: `${id.slice(0, -1)}f` },
		i18n: { locale: "en" },
	}) as unknown as Partial<App.Locals>;
const editor = person("00000000-0000-4000-8000-0000000000e1", "Edith", [
	"editors",
]);
const reader = person("00000000-0000-4000-8000-0000000000d1", "Dora", [
	"readers",
]);
const member = person("00000000-0000-4000-8000-0000000000b1", "Max", [
	"member",
]);
const admin = person("00000000-0000-4000-8000-0000000000a1", "Ada", [
	config.auth.groups.adminGroup,
]);
const anonymous = { i18n: { locale: "en" } } as unknown as Partial<App.Locals>;

// A 1x1 PNG.
const PNG = Uint8Array.from(
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHKdm7wAAAABJRU5ErkJggg==",
		"base64",
	),
);

let openId = "";
let openSlug = "";
let closedSlug = "";
let closedId = "";
let openTypeId = "";
let frozenSlug = "";

async function newProtocol(typeId: string, date: string) {
	return transaction((tx) =>
		createProtocol(
			tx,
			{ typeId, date: Temporal.PlainDate.from(date), startNow: false },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
}

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
	startPermissions(config);
	await db()
		.insert(user)
		.values(
			[editor, reader, member, admin]
				.map(({ user: u }) => u!)
				.map((u) => ({
					id: u.id,
					name: u.name,
					email: u.email,
					locale: "en",
				})),
		);
	const accessLists = {
		public: ["member"],
		internal: ["readers"],
		editorial: ["editors"],
		manage: [],
	};
	const [open] = await db()
		.insert(meetingType)
		.values({ name: "Open board", shortName: "Oboard", anonymousRead: true })
		.returning({ id: meetingType.id });
	const [closed] = await db()
		.insert(meetingType)
		.values({ name: "Closed board", shortName: "Cboard" })
		.returning({ id: meetingType.id });
	for (const type of [open!, closed!]) {
		await transaction((tx) =>
			replaceAccessLists(tx, type.id, accessLists, {
				hooks: noHooks,
				actor: { kind: "system" },
			}),
		);
	}
	openTypeId = open!.id;
	const first = await newProtocol(open!.id, "2026-12-24");
	openId = first.id;
	openSlug = first.slug;
	const second = await newProtocol(closed!.id, "2026-12-24");
	closedId = second.id;
	closedSlug = second.slug;
	const third = await newProtocol(open!.id, "2026-12-25");
	frozenSlug = third.slug;
	// raw-sql: freeze one protocol, as publishing would.
	await database.sql`UPDATE protocol SET status = 'published', drafted_at = now(), published_at = now(), published_markdown = 'x', published_markdown_public = 'x' WHERE id = ${third.id}`;
});
afterAll(async () => {
	stopPermissions();
	stopStorage();
	await stopJobs();
	await stopBus();
	await stopDatabase();
});

type Locals = Partial<App.Locals>;

/** The upload route's response for a multipart form. */
function upload(
	locals: Locals,
	slug: string,
	fields: Record<string, string | File>,
	headers: Record<string, string> = { accept: "application/json" },
) {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return POST({
		locals,
		params: { slug },
		url: new URL(`http://localhost/protocols/${slug}/attachments`),
		request: new Request(`http://localhost/protocols/${slug}/attachments`, {
			method: "POST",
			body,
			headers,
		}),
		getClientAddress: () => "192.0.2.1",
	} as never);
}

const png = (name = "plan.png", type = "image/png") =>
	new File([PNG], name, { type });

function download(locals: Locals, slug: string, name: string) {
	return GET({ locals, params: { slug, name } } as never);
}

async function refusalOf(promise: unknown) {
	try {
		await promise;
	} catch (thrown) {
		if (isHttpError(thrown)) {
			return {
				status: thrown.status,
				code: (thrown.body as { code?: string }).code,
			};
		}
		if (isRedirect(thrown)) return { status: thrown.status, code: undefined };
		throw thrown;
	}
	throw new Error("expected a refusal");
}

describe("uploading", () => {
	it("stores an image and lists it", async () => {
		const response = (await upload(editor, openSlug, {
			file: png(),
			access: "public",
		})) as Response;
		expect(response.status).toBe(201);
		expect(await response.json()).toMatchObject({
			name: "plan.png",
			access: "public",
			mime: "image/png",
			size: PNG.length,
		});
		const row = await findAttachment(db(), openId, "PLAN.PNG");
		expect(row?.file).toMatchObject({ state: "committed", kind: "attachment" });
		const audit =
			await database.sql`SELECT metadata FROM audit_log WHERE action = 'core:attachment.uploaded'`;
		expect(audit).toHaveLength(1);
	});

	it("keeps the attachment internal unless public is chosen", async () => {
		const response = (await upload(editor, openSlug, {
			file: new File(["notes"], "notes.txt", { type: "text/plain" }),
		})) as Response;
		expect(await response.json()).toMatchObject({ access: "internal" });
	});

	it("uses the file's name, or the requested one", async () => {
		const response = (await upload(editor, openSlug, {
			file: new File([PNG], "dir\\a:b%c.png", { type: "image/png" }),
		})) as Response;
		expect(await response.json()).toMatchObject({ name: "a-b-c.png" });
		const named = (await upload(editor, openSlug, {
			file: png(),
			name: "chosen.png",
		})) as Response;
		expect(await named.json()).toMatchObject({ name: "chosen.png" });
	});

	it("refuses a name that is taken ignoring case, or renames when asked", async () => {
		await expect(
			refusalOf(upload(editor, openSlug, { file: png("PLAN.png") })),
		).resolves.toEqual({ status: 409, code: "attachment-name-taken" });
		const response = (await upload(editor, openSlug, {
			file: png("plan.png"),
			renameIfTaken: "1",
		})) as Response;
		expect(await response.json()).toMatchObject({ name: "plan-2.png" });
		const again = (await upload(editor, openSlug, {
			file: png("plan.png"),
			renameIfTaken: "1",
		})) as Response;
		expect(await again.json()).toMatchObject({ name: "plan-3.png" });
	});

	it("refuses invalid names, types, content and sizes", async () => {
		await expect(
			refusalOf(upload(editor, openSlug, { file: png(), name: "a/b.png" })),
		).resolves.toMatchObject({ code: "attachment-invalid-name" });
		await expect(
			refusalOf(
				upload(editor, openSlug, {
					file: new File(["x"], "x.exe", { type: "application/x-msdownload" }),
				}),
			),
		).resolves.toEqual({ status: 415, code: "attachment-type-not-allowed" });
		// A file that is not the image it says it is.
		await expect(
			refusalOf(
				upload(editor, openSlug, {
					file: new File(["not a png"], "fake.png", { type: "image/png" }),
				}),
			),
		).resolves.toEqual({ status: 415, code: "attachment-type-not-allowed" });
		const rows = await db().query.storedFile.findMany({
			where: { state: "deleting" },
		});
		expect(rows.length).toBeGreaterThan(0);
	});

	it("refuses a body over the limit before reading it, and a file over it after", async () => {
		await submitForm(
			saveLimits,
			{ maxMegabytes: "1", mimeTypes: "text/plain\nimage/png" },
			{ locals: admin },
		).catch(() => undefined);
		const big = new File([new Uint8Array(1024 * 1024 + 1)], "big.txt", {
			type: "text/plain",
		});
		await expect(
			refusalOf(upload(editor, openSlug, { file: big })),
		).resolves.toEqual({ status: 413, code: "attachment-too-large" });
		await expect(
			refusalOf(
				upload(
					editor,
					openSlug,
					{ file: big },
					{
						accept: "application/json",
						"content-length": String(2 * 1024 * 1024),
					},
				),
			),
		).resolves.toEqual({ status: 413, code: "attachment-too-large" });
		// The allow-list is the setting now: a PDF is no longer accepted.
		await expect(
			refusalOf(
				upload(editor, openSlug, {
					file: new File(["%PDF"], "a.pdf", { type: "application/pdf" }),
				}),
			),
		).resolves.toMatchObject({ code: "attachment-type-not-allowed" });
		await db().delete((await import("../db/schema/index.ts")).instanceSetting);
	});

	it("needs a sign-in, the permission, an open protocol and a form with a file", async () => {
		expect(
			await refusalOf(upload(anonymous, openSlug, { file: png("a.png") })),
		).toEqual({ status: 303, code: undefined });
		await expect(
			refusalOf(upload(reader, openSlug, { file: png("a.png") })),
		).resolves.toMatchObject({ status: 403 });
		await expect(
			refusalOf(upload(editor, "nope-2026-01-01", { file: png("a.png") })),
		).resolves.toMatchObject({ status: 404 });
		await expect(
			refusalOf(upload(editor, frozenSlug, { file: png("a.png") })),
		).resolves.toEqual({ status: 409, code: "protocol-read-only" });
		await expect(
			refusalOf(upload(editor, openSlug, { file: "text" })),
		).resolves.toMatchObject({ status: 400 });
	});

	it("sends a plain form post back to the protocol's page", async () => {
		const thrown = await Promise.resolve(
			upload(editor, openSlug, { file: png("form.png") }, {}),
		).catch((error: unknown) => error);
		expect(isRedirect(thrown)).toBe(true);
		expect(thrown).toMatchObject({
			status: 303,
			location: `/protocols/${openSlug}`,
		});
	});

	it("records no uploader for a system upload", async () => {
		const created = await uploadAttachment(attachmentDeps(), {
			protocolId: openId,
			typeId: openTypeId,
			name: "system.txt",
			access: "internal",
			declaredMime: "text/plain",
			body: (async function* () {
				yield new TextEncoder().encode("s");
			})(),
			policy: await attachmentPolicy(db()),
			renameIfTaken: false,
			actor: { kind: "system" },
			request: {},
		});
		const row = await findAttachment(db(), openId, created.name);
		expect(row?.uploadedBy).toBeNull();
	});

	it("reports the original refusal when abandoning the reservation fails too", async () => {
		const deps = attachmentDeps();
		const broken = new Proxy(db(), {
			get(target, key) {
				if (key === "update") {
					return () => {
						throw new Error("database gone");
					};
				}
				const value = Reflect.get(target, key, target);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		await expect(
			uploadAttachment(
				{ ...deps, files: { ...deps.files, database: broken } },
				{
					protocolId: openId,
					typeId: openTypeId,
					name: "fake2.png",
					access: "internal",
					declaredMime: "image/png",
					body: (async function* () {
						yield new TextEncoder().encode("not a png");
					})(),
					policy: await attachmentPolicy(db()),
					renameIfTaken: false,
					actor: { kind: "system" },
					request: {},
				},
			),
		).rejects.toMatchObject({ reason: "content-mismatch" });
	});

	it("rolls back when the storage write fails, and when the commit finds the reservation gone", async () => {
		const deps = attachmentDeps();
		const failing = {
			...deps,
			files: {
				...deps.files,
				storage: {
					...deps.files.storage,
					put: async () => {
						throw new Error("disk full");
					},
				},
			},
		};
		const input = {
			protocolId: openId,
			typeId: openTypeId,
			name: "disk.png",
			access: "internal" as const,
			declaredMime: "image/png",
			body: (async function* () {
				yield PNG;
			})(),
			policy: await attachmentPolicy(db()),
			renameIfTaken: false,
			actor: { kind: "system" as const },
			request: {},
		};
		await expect(uploadAttachment(failing, input)).rejects.toThrow("disk full");
		expect(await findAttachment(db(), openId, "disk.png")).toBeUndefined();

		// The reservation is removed between the write and the commit: the attachment is not created.
		const gone = {
			...deps,
			files: {
				...deps.files,
				storage: {
					...deps.files.storage,
					put: async (
						key: string,
						bytes: Uint8Array,
						options: { mime: string },
					) => {
						await deps.files.storage.put(key, bytes, options);
						await db().delete(storedFile).where(eq(storedFile.storageKey, key));
					},
				},
			},
		};
		await expect(
			uploadAttachment(gone, {
				...input,
				body: (async function* () {
					yield PNG;
				})(),
			}),
		).rejects.toThrow();
		expect(await findAttachment(db(), openId, "disk.png")).toBeUndefined();
	});
});

describe("downloading", () => {
	it("serves a public attachment to anonymous readers of a published, open protocol only", async () => {
		// Not published yet: anonymous visitors get nothing.
		await expect(
			refusalOf(download(anonymous, openSlug, "plan.png")),
		).resolves.toEqual({ status: 404, code: undefined });
		// raw-sql: publish the protocol, as publishing would.
		await database.sql`UPDATE protocol SET status = 'published', drafted_at = now(), published_at = now(), published_markdown = 'x', published_markdown_public = 'x' WHERE id = ${openId}`;
		const response = (await download(
			anonymous,
			openSlug,
			"plan.png",
		)) as Response;
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/png");
		expect(response.headers.get("content-disposition")).toBe(
			`inline; filename="plan.png"; filename*=UTF-8''plan.png`,
		);
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(response.headers.get("content-security-policy")).toContain(
			"sandbox",
		);
		expect(response.headers.get("cache-control")).toBe("private, no-cache");
		expect(response.headers.get("content-length")).toBe(String(PNG.length));
		expect(response.headers.get("etag")).toMatch(/^"[0-9a-f]{64}"$/);
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
		// An internal attachment is never anonymous.
		await expect(
			refusalOf(download(anonymous, openSlug, "notes.txt")),
		).resolves.toEqual({ status: 404, code: undefined });
	});

	it("gives internal attachments only to readers of internal text", async () => {
		await expect(
			refusalOf(download(member, openSlug, "notes.txt")),
		).resolves.toMatchObject({ status: 404 });
		const response = (await download(
			reader,
			openSlug,
			"notes.txt",
		)) as Response;
		expect(response.headers.get("content-disposition")).toMatch(/^attachment;/);
		expect(await response.text()).toBe("notes");
		expect(
			((await download(member, openSlug, "plan.png")) as Response).status,
		).toBe(200);
	});

	it("answers 404 for unknown protocols and attachments, and for an object that is gone", async () => {
		await expect(
			refusalOf(download(editor, "nope-2026-01-01", "plan.png")),
		).resolves.toMatchObject({ status: 404 });
		await expect(
			refusalOf(download(editor, openSlug, "missing.png")),
		).resolves.toMatchObject({ status: 404 });
		const row = await findAttachment(db(), openId, "chosen.png");
		const { storage } = await import("../storage/index.ts");
		await storage().delete(row!.file.storageKey);
		await expect(
			refusalOf(download(editor, openSlug, "chosen.png")),
		).resolves.toMatchObject({ status: 404 });
	});

	it("rethrows other storage errors", async () => {
		const row = await findAttachment(db(), openId, "plan.png");
		const { storage } = await import("../storage/index.ts");
		const spy = vi
			.spyOn(storage(), "get")
			.mockRejectedValueOnce(new Error("io"));
		await expect(download(editor, openSlug, row!.name)).rejects.toThrow("io");
		spy.mockRestore();
	});

	it("names non-ASCII files for download", async () => {
		await upload(editor, closedSlug, {
			file: new File(["x"], "Prüfung (1)*.txt", { type: "text/plain" }),
		});
		const response = (await download(
			editor,
			closedSlug,
			"Prüfung (1)*.txt",
		)) as Response;
		expect(response.headers.get("content-disposition")).toBe(
			`attachment; filename="Pr_fung (1)*.txt"; filename*=UTF-8''Pr%C3%BCfung%20%281%29%2A.txt`,
		);
	});
});

describe("the page and the list", () => {
	it("lists internal attachments only for readers of internal text", async () => {
		const data = (await loadPage({
			locals: editor,
			url: new URL(`http://localhost/protocols/${closedSlug}`),
			params: { slug: closedSlug },
		} as never)) as {
			attachments: unknown[];
			canUpload: boolean;
			slug: string;
		};
		expect(data.attachments).toHaveLength(1);
		expect(data.canUpload).toBe(true);
		expect(data.slug).toBe(closedSlug);
		const publicOnly = await listAttachments(db(), openId, { internal: false });
		expect(publicOnly.map((a) => a.name)).toEqual(["plan.png"]);
		const all = await listAttachments(db(), openId, { internal: true });
		expect(all.length).toBeGreaterThan(publicOnly.length);
	});
});

describe("removing", () => {
	it("removes the row, marks the file and audits, in the editor's form", async () => {
		const row = await findAttachment(db(), closedId, "Prüfung (1)*.txt");
		const outcome = await submitForm(
			remove,
			{ protocolId: closedId, attachmentId: row!.id },
			{ locals: editor },
		).catch((error: unknown) => error);
		expect(isRedirect(outcome)).toBe(true);
		expect(await findAttachment(db(), closedId, row!.name)).toBeUndefined();
		const file = await db().query.storedFile.findFirst({
			where: { id: row!.fileId },
		});
		expect(file?.state).toBe("deleting");
		const audit =
			await database.sql`SELECT 1 FROM audit_log WHERE action = 'core:attachment.deleted'`;
		expect(audit).toHaveLength(1);
	});

	it("refuses readers, unknown protocols and attachments, and published protocols", async () => {
		const row = await findAttachment(db(), openId, "notes.txt");
		const input = { protocolId: openId, attachmentId: row!.id };
		await expect(
			refusalOf(submitForm(remove, input, { locals: reader })),
		).resolves.toMatchObject({ status: 403 });
		await expect(
			refusalOf(
				submitForm(
					remove,
					{ ...input, protocolId: "00000000-0000-4000-8000-000000000999" },
					{ locals: editor },
				),
			),
		).resolves.toMatchObject({ code: "protocol-not-found" });
		// The open protocol is published by now.
		await expect(
			refusalOf(submitForm(remove, input, { locals: editor })),
		).resolves.toEqual({ status: 409, code: "protocol-read-only" });
		await expect(
			refusalOf(
				submitForm(
					remove,
					{ protocolId: closedId, attachmentId: row!.id },
					{ locals: editor },
				),
			),
		).resolves.toEqual({ status: 404, code: "attachment-not-found" });
	});

	it("reports that there is nothing to remove, and changes nothing", async () => {
		const removed = await transaction((tx) =>
			deleteAttachment(
				tx,
				{ hooks: noHooks, clock: () => Temporal.Now.instant() },
				{
					protocolId: closedId,
					attachmentId: "00000000-0000-4000-8000-000000000998",
					actor: { kind: "system" },
					request: {},
				},
			),
		);
		expect(removed).toBe(false);
		expect(await db().select().from(protocolAttachment)).not.toHaveLength(0);
	});
});

describe("the limits", () => {
	it("shows the defaults, saves a change as an admin and audits it", async () => {
		const before = (await loadAdmin({
			locals: admin,
			url: new URL("http://localhost/admin/attachments"),
		} as never)) as { maxMegabytes: number; mimeTypes: string; saved: boolean };
		expect(before.maxMegabytes).toBe(25);
		expect(before.mimeTypes).toContain("application/pdf");
		expect(before.saved).toBe(false);
		const outcome = await submitForm(
			saveLimits,
			{ maxMegabytes: "5", mimeTypes: "Application/PDF, image/png\nimage/png" },
			{ locals: admin },
		).catch((error: unknown) => error);
		expect(outcome).toMatchObject({
			status: 303,
			location: "/admin/attachments?saved=1",
		});
		const after = (await loadAdmin({
			locals: admin,
			url: new URL("http://localhost/admin/attachments?saved=1"),
		} as never)) as { maxMegabytes: number; mimeTypes: string; saved: boolean };
		expect(after).toEqual({
			maxMegabytes: 5,
			mimeTypes: "application/pdf\nimage/png",
			saved: true,
		});
		const audit =
			await database.sql`SELECT 1 FROM audit_log WHERE action = 'core:attachment.limits-changed'`;
		expect(audit).toHaveLength(2);
	});

	it("rejects bad values and everyone but admins", async () => {
		for (const bad of [
			{ maxMegabytes: "0", mimeTypes: "image/png" },
			{ maxMegabytes: "abc", mimeTypes: "image/png" },
			{ maxMegabytes: "5", mimeTypes: "" },
			{ maxMegabytes: "5", mimeTypes: "not a type" },
		]) {
			const outcome = await submitForm(saveLimits, bad, { locals: admin });
			expect(outcome.issues?.length).toBeGreaterThan(0);
		}
		await expect(
			refusalOf(
				submitForm(
					saveLimits,
					{ maxMegabytes: "5", mimeTypes: "image/png" },
					{ locals: editor },
				),
			),
		).resolves.toMatchObject({ status: 403 });
		await expect(
			refusalOf(
				loadAdmin({
					locals: editor,
					url: new URL("http://localhost/admin/attachments"),
				} as never),
			),
		).resolves.toMatchObject({ status: 403 });
		await expect(
			refusalOf(
				loadAdmin({
					locals: {},
					url: new URL("http://localhost/admin/attachments"),
				} as never),
			),
		).resolves.toMatchObject({ status: 303 });
	});
});
