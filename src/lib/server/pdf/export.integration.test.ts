import { eq } from "drizzle-orm";
import * as Y from "@y/y";
import { isHttpError } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
	ALL_INTERNAL_MARKERS,
	PUBLIC_MARKER,
	SOURCE_FIXTURE,
} from "../../../../tests/confidentiality/fixtures.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { noHooks } from "../../../../tests/helpers/hooks.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { readPdf } from "../../../../tests/helpers/pdf.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { GET as blockGET } from "../../../routes/(app)/protocols/[slug]/blocks/[ref]/export.pdf/+server.ts";
import { GET } from "../../../routes/(app)/protocols/[slug]/export.pdf/+server.ts";
import { redactInternal } from "#lib/syntax/access.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { createCollabStore } from "../collab/store.ts";
import { startBus, stopBus } from "../bus/index.ts";
import { db, startDatabase, stopDatabase, transaction } from "../db/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import {
	meetingType,
	protocolAttachment,
	protocolExport,
	storedFile,
	user,
} from "../db/schema/index.ts";
import { replaceAccessLists } from "../meeting-types/admin.ts";
import { startPermissions, stopPermissions } from "../permissions/index.ts";
import { protocolAccessDeps } from "../protocol-access/index.ts";
import { startJobs, stopJobs } from "../jobs/index.ts";
import { startStorage, stopStorage, storage } from "../storage/index.ts";
import { requestPolicy } from "../permissions/request.ts";
import { exportProtocolPdf, pdfPool, stopPdf } from "./index.ts";
import { attachmentSource } from "./attachment-source.ts";
import { PdfTimeoutError } from "./pool.ts";
import { createTemplate, resolveTemplate, saveTemplate } from "./templates.ts";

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
const reader = person("00000000-0000-4000-8000-0000000000d1", "Dora", [
	"readers",
]);
const member = person("00000000-0000-4000-8000-0000000000b1", "Max", [
	"member",
]);
const outsider = person("00000000-0000-4000-8000-0000000000c1", "Olga", []);
const anonymous = { i18n: { locale: "en" } } as unknown as Partial<App.Locals>;

// A 1x1 PNG.
const PNG = Uint8Array.from(
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHKdm7wAAAABJRU5ErkJggg==",
		"base64",
	),
);
const PUBLIC = "Budget approved";
const SECRET = "SECRET-SALARY-7f3a";
const SOURCE = `## ${PUBLIC}

Everyone sees this.

## Salary review {internal title="Personnel matter"}

${SECRET}
`;

const noop = async () => {};
let store: ReturnType<typeof createCollabStore>;

let typeId = "";
let counter = 0;

/** A protocol of the open type with `text` as its source and the given status. */
async function protocolWith(
	text: string,
	status: "planned" | "draft" | "published" = "draft",
) {
	counter += 1;
	const slug = `oboard-2027-01-${String(counter).padStart(2, "0")}`;
	// raw-sql: a protocol row without the template's front matter, so `text` is the whole source.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id) VALUES (${slug}, ${typeId}) RETURNING id`;
	const created = { id: row!.id as string, slug };
	const doc = new Y.Doc();
	doc.get("source").insert(0, text);
	await store.append(created.id, Y.encodeStateAsUpdate(doc), {
		kind: "system",
	});
	const frozen = status === "published";
	// raw-sql: set the status the way the lifecycle (or publishing) would.
	await database.sql`UPDATE protocol SET status = ${status},
		drafted_at = CASE WHEN ${status} = 'planned' THEN NULL ELSE now() END,
		published_at = CASE WHEN ${frozen} THEN now() END,
		published_markdown = ${frozen ? text : null},
		published_markdown_public = ${frozen ? redactInternal(text) : null}
		WHERE id = ${created.id}`;
	return created;
}

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	await startJobs(config, { log: silent as never });
	startPermissions(config);
	store = createCollabStore({
		database: db(),
		bus: { publish: noop } as never,
		jobs: { enqueue: noop } as never,
		recordAttribution: noop,
	});
	await db()
		.insert(user)
		.values(
			[reader, member, outsider].map(({ user: u }) => ({
				id: u!.id,
				name: u!.name,
				email: u!.email,
				locale: "en",
			})),
		);
	const [type] = await db()
		.insert(meetingType)
		.values({ name: "Open board", shortName: "Oboard", anonymousRead: true })
		.returning({ id: meetingType.id });
	typeId = type!.id;
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			typeId,
			{ public: ["member"], internal: ["readers"], editorial: [], manage: [] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
});
afterAll(async () => {
	await stopPdf();
	stopPermissions();
	stopStorage();
	await stopJobs();
	await stopBus();
	await stopDatabase();
});

function download(locals: Partial<App.Locals>, slug: string, query = "") {
	return GET({
		locals,
		params: { slug },
		url: new URL(`http://localhost/protocols/${slug}/export.pdf${query}`),
	} as never) as Promise<Response>;
}

async function refusal(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (thrown) {
		if (isHttpError(thrown)) return thrown.status;
		throw thrown;
	}
	throw new Error("expected a refusal");
}

describe("the PDF of a protocol", () => {
	it("is the public version by default, with the status watermark, as a download", async () => {
		const { slug } = await protocolWith(SOURCE);
		const response = await download(member, slug);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("application/pdf");
		expect(response.headers.get("content-disposition")).toContain(
			`filename="${slug}.pdf"`,
		);
		expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
		const { pages, text } = await readPdf(
			new Uint8Array(await response.arrayBuffer()),
		);
		expect(pages).toBe(1);
		expect(text).toContain(PUBLIC);
		expect(text).toContain("Everyone sees this.");
		expect(text).toContain("Personnel matter");
		expect(text).toContain("DRAFT");
		expect(text).not.toContain(SECRET);
	});

	it("gives a reader of internal parts the public version unless asked for the internal one", async () => {
		const { slug } = await protocolWith(SOURCE);
		const byDefault = await readPdf(
			new Uint8Array(await (await download(reader, slug)).arrayBuffer()),
		);
		expect(byDefault.text).not.toContain(SECRET);
		const internal = await readPdf(
			new Uint8Array(
				await (await download(reader, slug, "?version=internal")).arrayBuffer(),
			),
		);
		expect(internal.text).toContain(SECRET);
		expect(internal.text).toContain("Internal version, not for distribution");
	});

	it("never carries an internal marker in the public version (confidentiality)", async () => {
		for (const status of ["draft", "published"] as const) {
			const { slug } = await protocolWith(SOURCE_FIXTURE, status);
			for (const who of [member, reader, anonymous]) {
				if (who === anonymous && status === "draft") continue;
				const { text } = await readPdf(
					new Uint8Array(
						await (await download(who, slug, "?version=public")).arrayBuffer(),
					),
				);
				expect(text).toContain(PUBLIC_MARKER);
				for (const marker of ALL_INTERNAL_MARKERS) {
					expect(text, `the marker ${marker} leaked`).not.toContain(marker);
				}
			}
		}
	});

	it("refuses the internal version without permission, and unknown versions", async () => {
		const { slug } = await protocolWith(SOURCE);
		expect(await refusal(download(member, slug, "?version=internal"))).toBe(
			403,
		);
		expect(await refusal(download(reader, slug, "?version=secret"))).toBe(400);
	});

	it("refuses readers without access (403, 401 when anonymous) and answers 404 for a missing protocol", async () => {
		const { slug } = await protocolWith(SOURCE);
		expect(await refusal(download(outsider, slug))).toBe(403);
		expect(await refusal(download(anonymous, slug))).toBe(401);
		expect(await refusal(download(member, "nothing-2027-01-01"))).toBe(404);
	});

	it("lets anonymous visitors download a published protocol of a type with anonymous read", async () => {
		const { slug } = await protocolWith(SOURCE, "published");
		const response = await download(anonymous, slug);
		const { text } = await readPdf(
			new Uint8Array(await response.arrayBuffer()),
		);
		expect(text).toContain(PUBLIC);
		expect(text).not.toContain(SECRET);
		expect(text).not.toContain("DRAFT");
		expect(await refusal(download(anonymous, slug, "?version=internal"))).toBe(
			403,
		);
	});

	it("serves a stored export of a published protocol and renders when there is none", async () => {
		const { id, slug } = await protocolWith(SOURCE, "published");
		const stored = new TextEncoder().encode("%PDF-stored");
		const key = "files/stored-export-test";
		await storage().put(key, stored, { mime: "application/pdf" });
		const [file] = await db()
			.insert(storedFile)
			.values({
				storageKey: key,
				state: "committed",
				size: stored.length,
				sha256: "0".repeat(64),
				mime: "application/pdf",
				kind: "export",
				deleteAfter: Temporal.Now.instant().add({ hours: 1 }),
			})
			.returning({ id: storedFile.id });
		await db().insert(protocolExport).values({
			protocolId: id,
			kind: "protocol",
			access: "public",
			fileId: file!.id,
			templateVersion: 1,
		});
		const served = await download(member, slug);
		expect(Buffer.from(await served.arrayBuffer()).toString()).toBe(
			"%PDF-stored",
		);
		// The internal version has no stored file: it is rendered from the frozen text.
		const internal = await readPdf(
			new Uint8Array(
				await (await download(reader, slug, "?version=internal")).arrayBuffer(),
			),
		);
		expect(internal.text).toContain(SECRET);
		// A stored file whose object is gone is rendered instead.
		await storage().delete(key);
		const rendered = await readPdf(
			new Uint8Array(await (await download(member, slug)).arrayBuffer()),
		);
		expect(rendered.text).toContain(PUBLIC);
		// So is one whose file is not committed.
		// raw-sql: mark the file as being deleted.
		await database.sql`UPDATE stored_file SET state = 'deleting' WHERE id = ${file!.id}`;
		const again = await readPdf(
			new Uint8Array(await (await download(member, slug)).arrayBuffer()),
		);
		expect(again.text).toContain(PUBLIC);
	});

	it("embeds the protocol's images and shows the alternative text of any other", async () => {
		const { id, slug } = await protocolWith(
			"![A red dot](dot.png)\n\n![Gone](gone.png)\n\n![Nope](nope.png)\n\n![Remote](https://example.org/x.png)\n",
		);
		const key = "files/image-export-test";
		await storage().put(key, PNG, { mime: "image/png" });
		const gone = "files/image-gone-test";
		const files = await db()
			.insert(storedFile)
			.values(
				[key, gone].map((storageKey) => ({
					storageKey,
					state: "committed" as const,
					size: PNG.length,
					sha256: "0".repeat(64),
					mime: "image/png",
					kind: "attachment",
					deleteAfter: Temporal.Now.instant().add({ hours: 1 }),
				})),
			)
			.returning({ id: storedFile.id });
		await db()
			.insert(protocolAttachment)
			.values([
				{
					protocolId: id,
					name: "dot.png",
					access: "public",
					fileId: files[0]!.id,
				},
				{
					protocolId: id,
					name: "gone.png",
					access: "public",
					fileId: files[1]!.id,
				},
			]);
		const { text } = await readPdf(
			new Uint8Array(await (await download(member, slug)).arrayBuffer()),
		);
		// The stored image is embedded (no alternative text); a missing object and an external one fall back.
		expect(text).not.toContain("A red dot");
		expect(text).toContain("Gone");
		expect(text).toContain("Remote");
	});

	it("passes on a storage failure while reading a stored export", async () => {
		const { id, slug } = await protocolWith(SOURCE, "published");
		const [file] = await db()
			.insert(storedFile)
			.values({
				storageKey: "files/broken-export-test",
				state: "committed",
				size: 1,
				sha256: "0".repeat(64),
				mime: "application/pdf",
				kind: "export",
				deleteAfter: Temporal.Now.instant().add({ hours: 1 }),
			})
			.returning({ id: storedFile.id });
		await db().insert(protocolExport).values({
			protocolId: id,
			kind: "protocol",
			access: "public",
			fileId: file!.id,
			templateVersion: 1,
		});
		const get = vi
			.spyOn(storage(), "get")
			.mockRejectedValueOnce(new Error("disk failure"));
		await expect(download(member, slug)).rejects.toThrow("disk failure");
		get.mockRestore();
	});

	it("passes on a storage failure while reading an image", async () => {
		const { id, slug } = await protocolWith("![Logo](failing.png)\n");
		const [file] = await db()
			.insert(storedFile)
			.values({
				storageKey: "files/failing-image-test",
				state: "committed",
				size: 1,
				sha256: "0".repeat(64),
				mime: "image/png",
				kind: "attachment",
				deleteAfter: Temporal.Now.instant().add({ hours: 1 }),
			})
			.returning({ id: storedFile.id });
		await db().insert(protocolAttachment).values({
			protocolId: id,
			name: "failing.png",
			access: "public",
			fileId: file!.id,
		});
		const get = vi
			.spyOn(storage(), "get")
			.mockRejectedValueOnce(new Error("disk failure"));
		await expect(download(member, slug)).rejects.toThrow("disk failure");
		get.mockRestore();
	});

	it("renders a protocol of 20 pages in under 5 seconds", async () => {
		const text = Array.from(
			{ length: 60 },
			(_, n) =>
				`## Item ${n + 1}\n\n${"Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(40)}\n`,
		).join("\n");
		const { slug } = await protocolWith(text);
		const started = performance.now();
		const response = await download(member, slug);
		const bytes = new Uint8Array(await response.arrayBuffer());
		expect(performance.now() - started).toBeLessThan(5000);
		const { pages } = await readPdf(bytes);
		expect(pages).toBeGreaterThanOrEqual(20);
	});

	it("maps a timeout to 504 and passes other failures on", async () => {
		const { slug } = await protocolWith(SOURCE);
		const render = vi.spyOn(pdfPool(), "render");
		render.mockRejectedValueOnce(new PdfTimeoutError());
		expect(await refusal(download(member, slug))).toBe(504);
		render.mockRejectedValueOnce(new Error("boom"));
		await expect(download(member, slug)).rejects.toThrow("boom");
		render.mockRestore();
	});
});

/** Hooks without handlers: core's own rendering. */
const innerHooks = {
	run: async (
		_point: string,
		payload: unknown,
		options?: { inner: (p: unknown) => unknown },
	) => (options ? options.inner(payload) : payload),
} as never;

describe("the PDF of a block", () => {
	const options = {
		blocks: {
			fingerprint: "t",
			find: (name: string) =>
				name === "note"
					? {
							pluginId: "x",
							contribution: {
								lang: "note",
								bare: "markdown",
								body: "markdown",
							},
						}
					: undefined,
		} as never,
	};
	const BLOCKS = `Intro text

\`\`\`note
---
id: [
---
Broken front matter
\`\`\`

\`\`\`note
---
id: N-1
---
First note body
\`\`\`

\`\`\`note
---
id: N-2
---
Second note body
\`\`\`
`;

	async function exportBlock(
		slug: string,
		locals: Partial<App.Locals>,
		ref: string,
	) {
		const actor = locals.user
			? {
					kind: "user" as const,
					id: locals.user.id,
					groups: locals.user.groups,
				}
			: { kind: "anonymous" as const };
		return exportProtocolPdf(
			{
				database: db(),
				access: protocolAccessDeps(),
				policy: await requestPolicy(locals as App.Locals),
				hooks: innerHooks,
				storage: storage(),
				pool: pdfPool(),
				attachments: (id) => attachmentSource(db(), storage(), id),
				parseOptions: options,
				clock: () => Temporal.Instant.from("2027-01-05T10:00:00Z"),
				template: (typeId) => resolveTemplate(db(), storage(), typeId),
				timeZone: async () => "Europe/Berlin",
			},
			{ slug, actor, version: null, blockRef: ref, locale: "en" },
		);
	}

	it("prints only the block with that id, always public", async () => {
		const { slug } = await protocolWith(BLOCKS);
		const file = await exportBlock(slug, member, "N-2");
		expect(file!.filename).toBe(`${slug}-N-2.pdf`);
		const { text } = await readPdf(file!.bytes);
		expect(text).toContain("Second note body");
		expect(text).not.toContain("First note body");
		expect(text).not.toContain("Intro text");
		expect(await exportBlock(slug, member, "N-9")).toBeUndefined();
	});

	it("is a 404 on the route when the protocol has no such block", async () => {
		const { slug } = await protocolWith(BLOCKS);
		expect(
			await refusal(
				Promise.resolve(
					blockGET({
						locals: member,
						params: { slug, ref: "N-1" },
						url: new URL(`http://localhost/x`),
					} as never),
				),
			),
		).toBe(404);
	});
});

describe("the template of a meeting type", () => {
	it("is the built-in one (version 1) without a selection, and the selected one otherwise", async () => {
		const { slug } = await protocolWith(SOURCE);
		const exportOnce = async () =>
			exportProtocolPdf(
				{
					database: db(),
					access: protocolAccessDeps(),
					policy: await requestPolicy(member as App.Locals),
					hooks: innerHooks,
					storage: storage(),
					pool: pdfPool(),
					attachments: (id) => attachmentSource(db(), storage(), id),
					parseOptions: {},
					clock: () => Temporal.Instant.from("2027-01-05T10:00:00Z"),
					template: (id) => resolveTemplate(db(), storage(), id),
					timeZone: async () => "Europe/Berlin",
				},
				{
					slug,
					actor: {
						kind: "user",
						id: member.user!.id,
						groups: member.user!.groups,
					},
					version: null,
					locale: "en",
				},
			);
		const builtIn = await exportOnce();
		expect(builtIn!.templateVersion).toBe(1);

		const templateId = await transaction((tx) =>
			createTemplate(
				tx,
				{ name: "Custom" },
				{
					actor: { kind: "system" },
					request: {},
					clock: () => Temporal.Now.instant(),
				},
			),
		);
		await transaction((tx) =>
			saveTemplate(
				tx,
				templateId,
				{
					name: "Custom",
					html: "<p>CUSTOM-TEMPLATE-MARKER {{ protocol.title }}</p>",
					css: "",
					header: "",
					footer: "",
				},
				{
					actor: { kind: "system" },
					request: {},
					clock: () => Temporal.Now.instant(),
				},
			),
		);
		await db()
			.update(meetingType)
			.set({ templateId })
			.where(eq(meetingType.id, typeId));
		try {
			const custom = await exportOnce();
			expect(custom!.templateVersion).toBeGreaterThan(1);
			const { text } = await readPdf(custom!.bytes);
			expect(text).toContain("CUSTOM-TEMPLATE-MARKER Open board");
			expect(text).not.toContain(PUBLIC);
		} finally {
			await db()
				.update(meetingType)
				.set({ templateId: null })
				.where(eq(meetingType.id, typeId));
		}
	});
});
