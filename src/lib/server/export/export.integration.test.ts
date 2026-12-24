import { randomUUID } from "node:crypto";
import { buffer } from "node:stream/consumers";
import * as Y from "@y/y";
import { eq } from "drizzle-orm";
import * as v from "valibot";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import {
	ALL_INTERNAL_MARKERS,
	PUBLIC_MARKER,
	SOURCE_FIXTURE,
} from "../../../../tests/confidentiality/fixtures.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { readZip, zipLines, zipText } from "../../../../tests/helpers/zip.ts";
import { GET as zipGET } from "../../../routes/(app)/protocols/[slug]/export.zip/+server.ts";
import { POST as downloadPOST } from "../../../routes/(app)/admin/export/[id]/download/+server.ts";
import { createCollabStore } from "../collab/store.ts";
import { db, startDatabase, stopDatabase } from "../db/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	instanceExport,
	meetingType,
	pluginSetting,
	protocol as protocolTable,
	user,
	userGroupSync,
} from "../db/schema/index.ts";
import { startPermissions, stopPermissions } from "../permissions/index.ts";
import {
	registrations,
	setActivePlugins,
} from "#lib/plugin-runtime/instance.ts";
import { redactInternal } from "#lib/syntax/access.ts";
import { Temporal } from "#lib/time/temporal.ts";
import {
	startStorage,
	StorageNotFoundError,
	stopStorage,
	storage,
} from "../storage/index.ts";
import {
	cleanupExports,
	downloadExport,
	EXPORT_RETRIES,
	EXPORT_RUN_JOB,
	listExports,
	requestExport,
	type RunDeps,
	runExport,
} from "./exports.ts";
import { auditActorOf } from "./core-datasets.ts";
import { exportRunDeps, instanceDatasets, protocolZipDeps } from "./index.ts";
import { writeInstanceZip } from "./instance-zip.ts";
import { exportJobs } from "./jobs.ts";
import { protocolZip } from "./protocol-zip.ts";
import { createZip } from "./zip.ts";

const database = await useTestDatabase();
const config = configFor(database);
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));
// The fixture plugin of these tests has no database login of its own.
vi.mock("#lib/plugin-runtime/instance.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("#lib/plugin-runtime/instance.ts")>()),
	runInPluginTransaction: (
		_plugin: string,
		fn: (tx: never) => Promise<unknown>,
	) => db().transaction((tx) => fn(tx as never)),
}));
// Purging a protocol emits an event, whose delivery needs the queue.
vi.mock("../jobs/index.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("../jobs/index.ts")>()),
	jobs: () => ({ enqueue: async () => "job" }),
}));
vi.mock("$app/server", () => import("../../../../tests/helpers/app-server.ts"));
const state = vi.hoisted(() => ({ config: undefined as never }));
state.config = config as never;
useLocale("en");

const silent = { info() {}, warn() {}, error() {}, fatal() {} };
const START = Temporal.Instant.from("2026-12-23T10:00:00Z");
const clock = new FakeClock(START);
const now = () => clock.now();
const REQUEST = { ip: "192.0.2.1", userAgent: "Vitest" };
const ADA = "00000000-0000-4000-8000-0000000000a1";
const MAX = "00000000-0000-4000-8000-0000000000b1";
const person = (id: string, groups: string[]) =>
	({
		user: {
			id,
			name: "Someone",
			email: "someone@example.org",
			locale: "en",
			groups: new Set(groups),
		},
		session: { id: "s" },
		i18n: { locale: "en" },
	}) as unknown as App.Locals;
const admin = person(ADA, ["admin"]);
const member = person(MAX, ["member"]);
const board = person(MAX, ["board"]);
const nobody = { i18n: { locale: "en" } } as unknown as App.Locals;

let typeId = "";
let protocol = { id: "", slug: "" };
const PUBLIC_FILE = "agenda.txt";
const INTERNAL_FILE = "salaries.pdf";

/** A committed stored file with these bytes; without bytes its object is missing. */
async function stored(bytes: string | undefined, mime: string) {
	const key = `files/${randomUUID()}`;
	if (bytes !== undefined) {
		await storage().put(key, new TextEncoder().encode(bytes), { mime });
	}
	// raw-sql: a committed file as the upload leaves it.
	const [row] = await database.sql`
		INSERT INTO stored_file (storage_key, state, size, sha256, mime, kind, delete_after)
		VALUES (${key}, 'committed', ${bytes?.length ?? 3}, ${"0".repeat(64)}, ${mime}, 'attachment', now())
		RETURNING id`;
	return row!.id as string;
}

async function attach(name: string, access: string, fileId: string) {
	// raw-sql: an attachment row (the upload path is tested elsewhere).
	await database.sql`
		INSERT INTO protocol_attachment (protocol_id, name, access, file_id)
		VALUES (${protocol.id}, ${name}, ${access}, ${fileId})`;
}

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	startPermissions(config);
	await db()
		.insert(user)
		.values([
			{ id: ADA, name: "Ada", email: "ada@example.org", locale: "en" },
			{ id: MAX, name: "Max", email: "max@example.org", locale: "de" },
		]);
	const [type] = await db()
		.insert(meetingType)
		.values({
			name: "Board",
			shortName: "Board",
			pluginConfig: {
				"builtin:meetings": { defaultUrl: "" },
				"gone:plugin": { key: "SECRET-gone" },
			},
		})
		.returning({ id: meetingType.id });
	typeId = type!.id;
	// raw-sql: access lists as the admin page writes them.
	await database.sql`
		INSERT INTO meeting_type_access (type_id, level, group_name)
		VALUES (${typeId}, 'public', 'member'), (${typeId}, 'internal', 'board'), (${typeId}, 'editorial', 'editors'), (${typeId}, 'manage', 'chairs')`;
	// raw-sql: a published protocol, as publishing leaves it.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, starts_at_local, drafted_at, published_at, published_markdown, published_markdown_public)
		VALUES ('board-2026-12-01', ${typeId}, 'published', '2026-12-01 18:00', now(), now(), ${SOURCE_FIXTURE}, ${redactInternal(SOURCE_FIXTURE)})
		RETURNING id, slug`;
	protocol = row as never;
	const doc = new Y.Doc();
	doc.get("source").insert(0, SOURCE_FIXTURE);
	const noop = async () => {};
	await createCollabStore({
		database: db(),
		bus: { publish: noop } as never,
		jobs: { enqueue: noop } as never,
		recordAttribution: noop,
	}).append(protocol.id, Y.encodeStateAsUpdate(doc), { kind: "system" });
	await attach(
		PUBLIC_FILE,
		"public",
		await stored("agenda text", "text/plain"),
	);
	await attach(
		INTERNAL_FILE,
		"internal",
		await stored("%PDF-internal", "application/pdf"),
	);
});
afterAll(async () => {
	stopPermissions();
	stopStorage();
	await stopDatabase();
});

describe("the protocol ZIP", () => {
	const get = async (locals: App.Locals, query = "", slug = protocol.slug) =>
		zipGET({
			locals,
			params: { slug },
			url: new URL(`http://localhost/protocols/${slug}/export.zip${query}`),
		} as never);
	const files = async (response: Response) =>
		readZip(new Uint8Array(await response.arrayBuffer()));

	it("gives a public reader the public text and attachments only", async () => {
		const response = await get(member);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/zip");
		expect(response.headers.get("content-disposition")).toContain(
			"board-2026-12-01.zip",
		);
		const zip = await files(response);
		expect([...zip.keys()]).toEqual([
			"protocol.public.md",
			`attachments/${PUBLIC_FILE}`,
			"manifest.json",
		]);
		expect(zipText(zip, "protocol.public.md")).toContain(PUBLIC_MARKER);
		for (const bytes of zip.values()) {
			for (const marker of [...ALL_INTERNAL_MARKERS, INTERNAL_FILE]) {
				expect(bytes.toString()).not.toContain(marker);
			}
		}
		expect(JSON.parse(zipText(zip, "manifest.json"))).toMatchObject({
			format: "tingbok-protocol",
			formatVersion: 1,
			protocol: {
				id: protocol.id,
				slug: protocol.slug,
				status: "published",
				date: "2026-12-01 18:00",
				type: { id: typeId, name: "Board", shortName: "Board" },
			},
			texts: [{ version: "public", path: "protocol.public.md" }],
			attachments: [
				{
					name: PUBLIC_FILE,
					access: "public",
					path: `attachments/${PUBLIC_FILE}`,
				},
			],
		});
	});

	it("refuses the internal version without internal read, and gives an internal reader everything", async () => {
		await expect(get(member, "?version=internal")).rejects.toMatchObject({
			status: 403,
		});
		const response = await get(board, "?version=internal");
		expect(response.headers.get("content-disposition")).toContain(
			"-internal.zip",
		);
		const zip = await files(response);
		for (const marker of ALL_INTERNAL_MARKERS) {
			expect(zipText(zip, "protocol.internal.md")).toContain(marker);
		}
		expect(zipText(zip, `attachments/${INTERNAL_FILE}`)).toBe("%PDF-internal");
	});

	it("refuses visitors, other groups and a bad version, and does not find an unknown protocol", async () => {
		await expect(get(nobody)).rejects.toMatchObject({ status: 401 });
		await expect(get(person(MAX, []))).rejects.toMatchObject({ status: 403 });
		await expect(get(member, "?version=all")).rejects.toMatchObject({
			status: 400,
		});
		await expect(get(member, "", "nope")).rejects.toMatchObject({
			status: 404,
		});
	});
});

describe("a protocol ZIP that cannot be finished", () => {
	const zipOf = (extra: object) =>
		protocolZip(
			{
				...protocolZipDeps({ can: () => true } as never),
				log: { warn },
				...extra,
			},
			{
				protocol: { id: protocol.id },
				actor: { kind: "system" },
				version: "internal",
			},
		);
	const warn = vi.fn();

	it("breaks the download off when storage fails", async () => {
		const zip = await zipOf({
			storage: {
				get: async () => {
					throw new Error("storage down");
				},
			},
		});
		await expect(buffer(zip!.stream)).rejects.toThrow("storage down");
	});

	it("names a missing file in the manifest without a path, and logs it", async () => {
		const zip = await zipOf({
			storage: {
				get: async (key: string) => {
					throw new StorageNotFoundError(key);
				},
			},
		});
		const files = await readZip(await buffer(zip!.stream));
		expect([...files.keys()]).toEqual([
			"protocol.internal.md",
			"manifest.json",
		]);
		expect(
			JSON.parse(zipText(files, "manifest.json")).attachments,
		).toMatchObject([{ path: null }, { path: null }]);
		expect(warn).toHaveBeenCalledWith(
			{ protocolId: protocol.id, missing: 2 },
			expect.any(String),
		);
	});

	it("is not found when the protocol goes while it is read", async () => {
		const ghost = { id: randomUUID(), slug: "x", typeId, status: "publishing" };
		expect(
			await zipOf({
				database: { query: { protocol: { findFirst: async () => ghost } } },
			}),
		).toBeUndefined();
	});
});

describe("the instance export", () => {
	const enqueued: { name: string; data: object }[] = [];
	const enqueue = async (name: string, data: object) => {
		enqueued.push({ name, data });
		return "job";
	};
	const request = () =>
		db().transaction((tx) =>
			requestExport(
				tx,
				{ enqueue, clock: now },
				{ userId: ADA, request: REQUEST },
			),
		);
	const deps = (extra: Partial<RunDeps> = {}): RunDeps => {
		const base = exportRunDeps();
		return {
			...base,
			clock: now,
			log: silent,
			files: { ...base.files, clock: now },
			...extra,
		};
	};
	const run = (exportId: string, attempt = 0, extra: Partial<RunDeps> = {}) =>
		runExport(deps(extra), { exportId }, { attempt } as never);
	const rowOf = async (id: string) =>
		(await db().query.instanceExport.findFirst({ where: { id } }))!;
	const fileOf = (id: string) =>
		db().query.storedFile.findFirst({ where: { id } });
	const audited = async (exportId: string) =>
		(
			await db().query.auditLog.findMany({
				where: { targetId: exportId },
				orderBy: { seq: "asc" },
			})
		).map((entry) => entry.action);
	const claim = (exportId: string) =>
		downloadExport(
			{ files: deps().files, clock: now },
			{ exportId, userId: ADA, request: REQUEST },
		);
	const ready = async () => {
		const id = (await request())!;
		await run(id);
		return id;
	};
	const bytesOf = async (body: ReadableStream<Uint8Array>) =>
		new Uint8Array(await new Response(body).arrayBuffer());

	beforeEach(async () => {
		clock.set(START);
		enqueued.length = 0;
		await db().delete(instanceExport);
	});

	it("allows one at a time, enqueues its job and audits it", async () => {
		const id = await request();
		expect(id).toBeDefined();
		expect(enqueued).toEqual([
			{ name: EXPORT_RUN_JOB, data: { exportId: id } },
		]);
		expect(await request()).toBeUndefined();
		expect(enqueued).toHaveLength(1);
		expect(await audited(id!)).toEqual(["core:instance-export.requested"]);
		expect(await listExports(db())).toMatchObject([
			{ id, state: "queued", requestedBy: "Ada", expiresAt: null, size: null },
		]);

		await run(id!);
		await db().update(instanceExport).set({ requestedBy: null });
		const [listed] = await listExports(db());
		expect(listed).toMatchObject({ state: "ready", requestedBy: null });
		expect(listed!.size).toBeGreaterThan(0);
		expect(listed!.expiresAt).not.toBeNull();
	});

	it("leaves out a protocol that was deleted while it ran", async () => {
		const zip = createZip(START);
		const bytes = buffer(zip.output);
		const ghost = { id: randomUUID(), at: START, owners: {} };
		const manifest = await writeInstanceZip(
			{
				...exportRunDeps().zip,
				datasets: {
					all: () => [
						{
							key: "core/protocols",
							plugin: "core",
							name: "protocols",
							schemaVersion: 1,
							bulkExport: true,
						} as never,
					],
					list: async () => ({ refs: [ghost] }),
					export: async () => [{ ...ghost, data: {} }],
				},
			},
			zip,
			START,
		);
		expect(manifest).toMatchObject({ protocols: 0, missingFiles: [] });
		expect([...(await readZip(await bytes)).keys()]).toEqual([
			"data/core/protocols.jsonl",
			"manifest.json",
		]);
	});

	it("holds the source data without secrets, and is used up by one download", async () => {
		await db()
			.insert(pluginSetting)
			.values([
				{
					pluginId: "builtin:people",
					scope: "global",
					scopeId: "",
					value: { autoCreatePeople: false },
				},
				{
					pluginId: "gone:plugin",
					scope: "global",
					scopeId: "",
					value: { key: "SECRET-gone" },
				},
			]);
		const image = await stored("PNG", "image/png");
		const lost = await stored(undefined, "image/png");
		// raw-sql: settings that name files, one of whose bytes are gone.
		await database.sql`
			INSERT INTO instance_setting (key, value) VALUES
				('test.image', ${database.sql.json({ image: { fileId: image } })}),
				('test.lost', ${database.sql.json([{ fileId: lost }])})`;
		// raw-sql: a template with one saved version and an asset, and one never saved.
		const [template] = await database.sql`
			INSERT INTO pdf_template (name) VALUES ('Letterhead'), ('Empty') RETURNING id`;
		const [version] = await database.sql`
			INSERT INTO pdf_template_version (template_id, html, css, header, footer)
			VALUES (${template!.id}, '<p>', '', '', '') RETURNING version`;
		await database.sql`
			INSERT INTO pdf_template_asset (version, name, file_id) VALUES (${version!.version}, 'logo', ${image})`;
		await attach(
			"lost.pdf",
			"internal",
			await stored(undefined, "application/pdf"),
		);

		const id = await ready();
		const row = await rowOf(id);
		expect(row.expiresAt!.equals(START.add({ hours: 24 }))).toBe(true);
		const { body, size, finishedAt } = await claim(id);
		expect(finishedAt.equals(START)).toBe(true);
		const bytes = await bytesOf(body);
		expect(bytes.byteLength).toBe(size);
		const zip = await readZip(bytes);

		const manifest = JSON.parse(zipText(zip, "manifest.json"));
		expect(manifest).toMatchObject({
			format: "tingbok-instance",
			formatVersion: 1,
			createdAt: START.toString(),
			protocols: 1,
			missingFiles: [
				`protocols/${protocol.slug}/attachments/lost.pdf`,
				`files/${lost}`,
			],
		});
		expect(
			manifest.datasets.map((entry: { key: string }) => entry.key),
		).toEqual([
			"core/meeting-types",
			"core/protocols",
			"core/users",
			"core/pdf-templates",
			"core/instance-settings",
			"core/plugin-settings",
		]);
		for (const entry of manifest.datasets) {
			expect(zipLines(zip, entry.path)).toHaveLength(entry.records);
		}
		expect(zipLines(zip, "data/core/meeting-types.jsonl")).toMatchObject([
			{
				id: typeId,
				data: {
					access: {
						public: ["member"],
						internal: ["board"],
						editorial: ["editors"],
						manage: ["chairs"],
					},
					pluginSettings: { "gone:plugin": { values: null, secretsSet: [] } },
				},
			},
		]);
		expect(zipLines(zip, "data/core/protocols.jsonl")[0]).toMatchObject({
			id: protocol.id,
			data: { slug: protocol.slug, startsAt: "2026-12-01T18:00:00" },
		});
		expect(
			zipLines(zip, "data/core/users.jsonl").map((entry) => entry.id),
		).toEqual([ADA, MAX]);
		expect(
			zipLines(zip, "data/core/pdf-templates.jsonl")
				.map((entry) => (entry.data as { current: unknown }).current !== null)
				.sort(),
		).toEqual([false, true]);
		expect(zipText(zip, "data/core/plugin-settings.jsonl")).toContain(
			"autoCreatePeople",
		);
		const folder = `protocols/${protocol.slug}/`;
		expect(zipText(zip, `${folder}protocol.internal.md`)).toContain(
			ALL_INTERNAL_MARKERS[0],
		);
		expect(zipText(zip, `${folder}protocol.public.md`)).not.toContain(
			ALL_INTERNAL_MARKERS[0],
		);
		expect(zipText(zip, `${folder}attachments/${INTERNAL_FILE}`)).toBe(
			"%PDF-internal",
		);
		expect(zipText(zip, `files/${image}`)).toBe("PNG");
		for (const content of zip.values())
			expect(content.toString()).not.toContain("SECRET-gone");

		expect(await rowOf(id)).toMatchObject({
			state: "downloaded",
			fileId: null,
			claimId: null,
		});
		expect((await fileOf(row.fileId!))!.state).toBe("deleting");
		expect(await audited(id)).toEqual([
			"core:instance-export.requested",
			"core:instance-export.download-started",
			"core:instance-export.downloaded",
		]);
		await expect(claim(id)).rejects.toMatchObject({ status: 409 });
	});

	it("gives the claim back when the download breaks, and takes over a lapsed one", async () => {
		const id = await ready();
		const broken = await claim(id);
		await expect(claim(id)).rejects.toMatchObject({ status: 409 });
		await broken.body.cancel();
		expect((await rowOf(id)).state).toBe("ready");

		const slow = await claim(id);
		clock.set(START.add({ minutes: 6 }));
		const second = await claim(id);
		// The slow one notices that it lost its claim, and leaves the row to the second.
		await expect(bytesOf(slow.body)).rejects.toThrow("lost its claim");
		expect((await rowOf(id)).state).toBe("downloading");
		await bytesOf(second.body);
		expect((await rowOf(id)).state).toBe("downloaded");
	});

	it("extends the claim while bytes flow, and ignores the end of a download that lost it", async () => {
		const id = await ready();
		const { body } = await claim(id);
		clock.set(START.add({ minutes: 2 }));
		await body.getReader().read();
		expect(
			(await rowOf(id)).claimUntil!.equals(START.add({ minutes: 7 })),
		).toBe(true);

		await db()
			.update(instanceExport)
			.set({ state: "ready", claimId: null, claimUntil: null });
		const other = await claim(id);
		await db()
			.update(instanceExport)
			.set({ claimId: randomUUID() })
			.where(eq(instanceExport.id, id));
		await bytesOf(other.body);
		expect((await rowOf(id)).state).toBe("downloading");
	});

	it("releases the claim when the file cannot be read", async () => {
		const id = await ready();
		const file = (await fileOf((await rowOf(id)).fileId!))!;
		const failing = vi
			.spyOn(storage(), "get")
			.mockRejectedValueOnce(new Error("storage down"));
		await expect(claim(id)).rejects.toThrow("storage down");
		failing.mockRestore();
		await storage().delete(file.storageKey);
		await expect(claim(id)).rejects.toMatchObject({ status: 404 });
		expect((await rowOf(id)).state).toBe("ready");
	});

	it("fails after the last attempt only, and leaves no file", async () => {
		const id = (await request())!;
		const datasets = {
			...instanceDatasets,
			list: async () => {
				throw new Error("no rows");
			},
		};
		const zip = { ...exportRunDeps().zip, datasets };
		await expect(run(id, 0, { zip })).rejects.toThrow("no rows");
		expect((await rowOf(id)).state).toBe("running");
		await expect(run(id, EXPORT_RETRIES, { zip })).rejects.toThrow("no rows");
		expect(await rowOf(id)).toMatchObject({ state: "failed", fileId: null });
		// A late delivery finds nothing to do.
		await run(id);
		expect((await rowOf(id)).state).toBe("failed");
	});

	it("lets only the latest attempt finish", async () => {
		const committed = async () =>
			(
				await db().query.storedFile.findMany({
					where: { kind: "instance-export", state: "committed" },
				})
			).length;
		const before = await committed();
		const id = (await request())!;
		const base = deps();
		const put = base.files.storage.putFile.bind(base.files.storage);
		const slow = {
			...base.files,
			storage: Object.assign(Object.create(base.files.storage), {
				putFile: async (...args: Parameters<typeof put>) => {
					await put(...args);
					await db()
						.update(instanceExport)
						.set({ runId: randomUUID() })
						.where(eq(instanceExport.id, id));
				},
			}),
		};
		await run(id, 0, { files: slow });
		expect(await rowOf(id)).toMatchObject({ state: "running", fileId: null });
		expect(await committed()).toBe(before);
	});

	it("exports the plugins' data page by page", async () => {
		const plugin = "test:notes" as never;
		const ref = (id: string) => ({ id, at: START, owners: { person: ["p"] } });
		registrations.registrar(plugin).datasets.register({
			name: "notes",
			label: { key: "x" } as never,
			owners: ["person"],
			schemaVersion: 3,
			schema: v.object({ n: v.string() }),
			list: async ({ cursor }) =>
				cursor === undefined
					? { refs: [ref("1")], cursor: "1" }
					: cursor === "1"
						? { refs: [], cursor: "2" }
						: { refs: [ref("3")] },
			export: async (ids) => ids.map((id) => ({ ...ref(id), data: { n: id } })),
		});
		setActivePlugins([plugin]);
		try {
			expect(instanceDatasets.all().at(-1)).toMatchObject({
				key: "test:notes/notes",
				plugin: "test:notes",
			});
			const { body } = await claim(await ready());
			const zip = await readZip(await bytesOf(body));
			expect(
				zipLines(zip, "data/test.notes/notes.jsonl").map((entry) => entry.id),
			).toEqual(["1", "3"]);
		} finally {
			setActivePlugins([]);
			registrations.forget(plugin);
		}
	});

	it("expires unused exports, returns lapsed claims, gives up unfinished ones and drops old rows", async () => {
		const id = await ready();
		await claim(id);
		clock.set(START.add({ minutes: 6 }));
		expect(await cleanupExports(db(), now)).toEqual({ expired: 0, failed: 0 });
		expect((await rowOf(id)).state).toBe("ready");
		const { fileId } = await rowOf(id);
		const waiting = (await request())!;
		clock.set(START.add({ hours: 25 }));
		expect(await cleanupExports(db(), now)).toEqual({ expired: 1, failed: 1 });
		expect(await rowOf(id)).toMatchObject({ state: "expired", fileId: null });
		expect((await rowOf(waiting)).state).toBe("failed");
		expect((await fileOf(fileId!))!.state).toBe("deleting");
		clock.set(START.add({ hours: 24 * 32 }));
		await cleanupExports(db(), now);
		expect(await listExports(db())).toEqual([]);
	});

	it("runs through its jobs", async () => {
		const [build, cleanup] = await exportJobs(() => deps());
		const id = (await request())!;
		await build!.handler({ exportId: id }, { attempt: 0 } as never);
		expect((await rowOf(id)).state).toBe("ready");
		clock.set(START.add({ hours: 25 }));
		await cleanup!.handler({}, { attempt: 0 } as never);
		expect((await rowOf(id)).state).toBe("expired");
	});

	describe("the download route", () => {
		const post = async (locals: App.Locals, id: string) =>
			downloadPOST({
				locals,
				params: { id },
				request: new Request("http://localhost/"),
				getClientAddress: () => "192.0.2.1",
			} as never);

		it("sends the file to an admin, once", async () => {
			clock.set(Temporal.Now.instant());
			const id = await ready();
			const response = await post(admin, id);
			expect(response.headers.get("cache-control")).toBe("private, no-store");
			expect(response.headers.get("content-disposition")).toMatch(
				/tingbok-export-\d{4}-\d{2}-\d{2}\.zip/,
			);
			const bytes = await response.arrayBuffer();
			expect(String(bytes.byteLength)).toBe(
				response.headers.get("content-length"),
			);
			await expect(post(admin, id)).rejects.toMatchObject({
				status: 409,
				body: { code: "export-unavailable" },
			});
		});

		it("refuses everyone else, and does not find unknown exports", async () => {
			await expect(post(member, randomUUID())).rejects.toMatchObject({
				status: 403,
			});
			await expect(post(nobody, randomUUID())).rejects.toMatchObject({
				status: 401,
			});
			await expect(post(admin, randomUUID())).rejects.toMatchObject({
				status: 404,
			});
			await expect(post(admin, "nope")).rejects.toMatchObject({ status: 404 });
		});
	});
});

describe("core's datasets", () => {
	const walk = async (key: string, query: object = {}) => {
		const ids: string[] = [];
		let cursor: string | undefined;
		do {
			const page = await instanceDatasets.list(key, {
				limit: 1,
				...query,
				...(cursor && { cursor }),
			});
			ids.push(...page.refs.map((ref) => ref.id));
			cursor = page.cursor;
		} while (cursor);
		return ids;
	};

	beforeAll(async () => {
		// raw-sql: a second type and a planned protocol without a start time, a stored user setting, and a
		// value of a scope the plugin has no settings for.
		const [other] = await database.sql`
			INSERT INTO meeting_type (name, short_name) VALUES ('Staff', 'Staff') RETURNING id`;
		await database.sql`
			INSERT INTO protocol (slug, type_id, starts_at_local, date_only)
			VALUES ('staff-2027-01-10', ${other!.id}, '2027-01-10 00:00', true)`;
		await database.sql`
			INSERT INTO user_setting (user_id, key, value) VALUES (${ADA}, 'protocol.layout', '"split"')`;
		await db()
			.insert(pluginSetting)
			.values({
				pluginId: "builtin:people",
				scope: "user",
				scopeId: ADA,
				value: { old: "SECRET-old" },
			});
		// The app announces the types it writes; these came by SQL, so the cached access lists start anew.
		stopPermissions();
		startPermissions(config);
	});

	it("writes the ZIP of a protocol that is not published yet", async () => {
		const zip = await protocolZip(
			protocolZipDeps({ can: () => true } as never),
			{
				protocol: { slug: "staff-2027-01-10" },
				actor: { kind: "system" },
				version: null,
			},
		);
		const files = await readZip(await buffer(zip!.stream));
		expect(JSON.parse(zipText(files, "manifest.json")).protocol).toMatchObject({
			status: "planned",
			date: "2027-01-10",
			publishedAt: null,
		});
	});

	it("exports user settings, and no value a plugin's schema does not know", async () => {
		expect(await instanceDatasets.export("core/users", [ADA])).toMatchObject([
			{
				data: {
					email: "ada@example.org",
					settings: { "protocol.layout": "split" },
				},
			},
		]);
		expect(
			await instanceDatasets.export("core/plugin-settings", [
				`builtin:people|user|${ADA}`,
			]),
		).toMatchObject([{ data: { values: {}, secretsSet: [] } }]);
	});

	it("pages through every record once, and exports the asked ones", async () => {
		for (const { key } of instanceDatasets.all()) {
			const all = (await instanceDatasets.list(key, { limit: 1000 })).refs.map(
				(ref) => ref.id,
			);
			expect(await walk(key), key).toEqual(all);
			expect(
				(await instanceDatasets.export(key, all))
					.map((record) => record.id)
					.sort(),
			).toEqual([...all].sort());
			expect(await instanceDatasets.export(key, ["missing"])).toEqual([]);
		}
	});

	it("names protocols and accounts for an admin's lists", async () => {
		expect(
			await instanceDatasets.titles("core/protocols", [protocol.id]),
		).toEqual(new Map([[protocol.id, protocol.slug]]));
		expect(
			[...(await instanceDatasets.titles("core/users", [ADA])).values()][0],
		).toBeTypeOf("string");
	});

	it("measures an account's age from its last sign-in or group refresh, else from its creation", async () => {
		const seen = Temporal.Instant.from("2026-11-01T08:00:00Z");
		const [row] = await db()
			.insert(user)
			.values({ name: "Idle", email: "idle@example.org", locale: "en" })
			.returning({ id: user.id, createdAt: user.createdAt });
		const atOf = async () =>
			(await instanceDatasets.export("core/users", [row!.id]))[0]!.at;
		expect((await atOf()).epochMilliseconds).toBe(row!.createdAt.getTime());
		await db()
			.insert(userGroupSync)
			.values({ userId: row!.id, refreshedAt: seen });
		expect((await atOf()).equals(seen)).toBe(true);
		const purge = (dryRun: boolean) =>
			instanceDatasets.purge("core/users", {
				ids: [row!.id, "not-a-uuid"],
				actor: { kind: "user", id: ADA },
				dryRun,
			});
		expect(await purge(true)).toEqual([row!.id]);
		expect(await atOf()).toBeDefined();
		expect(await purge(false)).toEqual([row!.id]);
		expect(await instanceDatasets.export("core/users", [row!.id])).toEqual([]);
	});

	it("lists and purges only the files that nothing links", async () => {
		const linked = await stored("a", "text/plain");
		await attach(`${randomUUID()}.txt`, "public", linked);
		const setting = await stored("b", "text/plain");
		// raw-sql: a setting that names a file, as the favicon's icons do.
		await database.sql`
			INSERT INTO instance_setting (key, value)
			VALUES ('test.icons', ${database.sql.json({ icons: { "32": setting } })})`;
		const left = [
			await stored("c", "text/plain"),
			await stored("d", "text/plain"),
		];
		const key = "core/stored-files";
		const listed = await walk(key);
		expect(listed).toEqual(expect.arrayContaining(left));
		expect(listed).not.toContain(linked);
		expect(listed).not.toContain(setting);
		expect(
			await walk(key, {
				olderThan: Temporal.Instant.from("2020-01-01T00:00Z"),
			}),
		).toEqual([]);
		const purge = (dryRun: boolean) =>
			instanceDatasets.purge(key, {
				ids: [...left, linked, setting],
				actor: { kind: "system" },
				dryRun,
			});
		expect((await purge(true)).sort()).toEqual([...left].sort());
		expect((await purge(false)).sort()).toEqual([...left].sort());
		expect(await purge(false)).toEqual([]);
		const states = await db().query.storedFile.findMany({
			columns: { id: true, state: true },
			where: { id: { in: [left[0]!, linked] } },
		});
		expect(states).toEqual(
			expect.arrayContaining([
				{ id: left[0], state: "deleting" },
				{ id: linked, state: "committed" },
			]),
		);
	});

	it("purges a protocol as an ordinary deletion", async () => {
		const extra = await db()
			.insert(protocolTable)
			.values({ slug: "board-2020-01-01", typeId })
			.returning({ id: protocolTable.id });
		const id = extra[0]!.id;
		const purge = (dryRun: boolean) =>
			instanceDatasets.purge("core/protocols", {
				ids: [id],
				actor: { kind: "user" },
				dryRun,
			});
		expect(await purge(true)).toEqual([id]);
		expect(await purge(false)).toEqual([id]);
		expect(await purge(false)).toEqual([]);
	});

	it("names the actor of a purge for the audit log", () => {
		expect(auditActorOf({ kind: "user", id: ADA })).toEqual({
			kind: "user",
			id: ADA,
		});
		expect(auditActorOf({ kind: "token" })).toEqual({ kind: "system" });
		expect(auditActorOf({ kind: "anonymous", id: "x" })).toEqual({
			kind: "anonymous",
		});
	});

	it("filters by owner and age", async () => {
		expect(
			await walk("core/meeting-types", {
				owner: { kind: "meetingType", id: typeId },
			}),
		).toEqual([typeId]);
		expect(
			await walk("core/protocols", {
				owner: { kind: "meetingType", id: typeId },
			}),
		).toEqual([protocol.id]);
		expect(
			await walk("core/protocols", {
				owner: { kind: "protocol", id: randomUUID() },
			}),
		).toEqual([]);
		expect(
			await walk("core/protocols", {
				olderThan: Temporal.Instant.from("2026-12-01T00:00:00Z"),
			}),
		).toEqual([]);
		expect(
			await walk("core/protocols", {
				olderThan: Temporal.Instant.from("2026-12-02T00:00:00Z"),
			}),
		).toEqual([protocol.id]);
	});
});
