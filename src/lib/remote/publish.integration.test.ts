/*
 * The publish and unpublish forms with the instance's own wiring: the real lint, the real PDF pool and
 * the real storage. The extracted text of the stored PDFs shows that the public one has no internal text.
 */
import * as Y from "@y/y";
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { HookAbort } from "@tingbok/plugin-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { configFor } from "../../../tests/helpers/db.ts";
import { noHooks } from "../../../tests/helpers/hooks.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { readPdf } from "../../../tests/helpers/pdf.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../tests/helpers/remote-functions.ts";
import { startBus, stopBus } from "../server/bus/index.ts";
import { createCollabStore } from "../server/collab/store.ts";
import { db, startDatabase, stopDatabase } from "../server/db/index.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { meetingType, user } from "../server/db/schema/index.ts";
import { startJobs, stopJobs } from "../server/jobs/index.ts";
import { replaceAccessLists } from "../server/meeting-types/admin.ts";
import { stopPdf } from "../server/pdf/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "../server/permissions/index.ts";
import { startStorage, stopStorage, storage } from "../server/storage/index.ts";
import { instancePublishDeps } from "../server/protocols/publish-instance.ts";
import { publish, remove, unpublish } from "./protocols.remote.ts";
import { load as loadDelete } from "../../routes/(app)/protocols/[slug]/delete/+page.server.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));
const state = vi.hoisted(() => ({ config: undefined as never }));

useLocale("en");
const database = await useTestDatabase();
const config = configFor(database);
state.config = config as never;
const silent = { info() {}, warn() {}, error() {}, fatal() {} };
const noop = async () => {};

const person = (n: number, name: string, groups: string[]) => ({
	user: {
		id: `00000000-0000-4000-8000-00000000000${n}`,
		name,
		email: `${name.toLowerCase()}@example.org`,
		locale: "en",
		groups: new Set(groups),
	},
	session: { id: `00000000-0000-4000-8000-00000000001${n}` },
	i18n: { locale: "en" },
});
const editor = person(1, "Edith", ["editors"]);
const manager = person(2, "Mona", ["managers"]);
const outsider = person(3, "Olga", []);
const SECRET = "SECRET-SALARY-7f3a";
const TEXT = `---
date: 2027-03-01
---

## Budget

Public line.

## Salary review {internal title="Personnel matter"}

${SECRET}
`;

let typeId = "";
let counter = 0;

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
			[editor, manager].map(({ user: u }) => ({
				id: u.id,
				name: u.name,
				email: u.email,
				locale: "en",
			})),
		);
	const [type] = await db()
		.insert(meetingType)
		.values({ name: "Board", shortName: "Brd" })
		.returning({ id: meetingType.id });
	typeId = type!.id;
	await db().transaction((tx) =>
		replaceAccessLists(
			tx,
			typeId,
			{
				public: [],
				internal: [],
				editorial: ["editors"],
				manage: ["managers"],
			},
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
});
afterAll(async () => {
	await stopPdf();
	stopPermissions();
	await stopJobs();
	stopStorage();
	await stopBus();
	await stopDatabase();
});

async function draft(): Promise<{ id: string; slug: string }> {
	counter += 1;
	const day = String(counter).padStart(2, "0");
	const slug = `brd-2027-03-${day}`;
	// raw-sql: a protocol row in draft status with a fresh slug.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at)
		VALUES (${slug}, ${typeId}, 'draft', now()) RETURNING id`;
	const id = row!.id as string;
	const store = createCollabStore({
		database: db(),
		bus: { publish: noop } as never,
		jobs: { enqueue: noop } as never,
		recordAttribution: noop,
	});
	const doc = new Y.Doc();
	// Each draft has its own date: protocols of one type that share a date are ambiguous (core/date-ambiguous).
	doc.get("source").insert(0, TEXT.replace("2027-03-01", `2027-03-${day}`));
	await store.append(id, Y.encodeStateAsUpdate(doc), { kind: "system" });
	return { id, slug };
}

async function redirectOf(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
	} catch (thrown) {
		if (isRedirect(thrown)) return thrown.location;
		throw thrown;
	}
	throw new Error("no redirect");
}
async function refusalOf(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (thrown) {
		if (isHttpError(thrown)) return thrown.status;
		throw thrown;
	}
	throw new Error("no refusal");
}
async function pdfText(key: string) {
	const stored = await storage().get(key);
	const chunks: Buffer[] = [];
	for await (const chunk of stored.body) chunks.push(chunk as Buffer);
	return readPdf(new Uint8Array(Buffer.concat(chunks)));
}

describe("the publish form", () => {
	it("publishes with real PDFs: the public one has no internal text, the internal one has it", async () => {
		const { id, slug } = await draft();
		expect(
			await redirectOf(
				submitForm(publish, { protocolId: id }, { locals: editor as never }),
			),
		).toBe(`/protocols/${slug}`);
		const row = (await db().query.protocol.findFirst({ where: { id } }))!;
		expect(row.status).toBe("published");
		const exports = await db().query.protocolExport.findMany({
			where: { protocolId: id },
			with: { file: true },
		});
		const publicPdf = await pdfText(
			exports.find((e) => e.access === "public")!.file.storageKey,
		);
		const internalPdf = await pdfText(
			exports.find((e) => e.access === "internal")!.file.storageKey,
		);
		expect(publicPdf.text).toContain("Public line.");
		expect(publicPdf.text).not.toContain(SECRET);
		expect(internalPdf.text).toContain(SECRET);
	});

	it("is refused to someone without edit rights, and the protocol stays a draft", async () => {
		const { id } = await draft();
		expect(
			await refusalOf(
				submitForm(publish, { protocolId: id }, { locals: outsider as never }),
			),
		).toBe(403);
		expect(
			(await db().query.protocol.findFirst({ where: { id } }))?.status,
		).toBe("draft");
	});
});

describe("the unpublish form", () => {
	it("is for managers: an editor is refused, a manager returns the protocol to draft", async () => {
		const { id, slug } = await draft();
		await redirectOf(
			submitForm(publish, { protocolId: id }, { locals: editor as never }),
		);
		expect(
			await refusalOf(
				submitForm(unpublish, { protocolId: id }, { locals: editor as never }),
			),
		).toBe(403);
		expect(
			await redirectOf(
				submitForm(unpublish, { protocolId: id }, { locals: manager as never }),
			),
		).toBe(`/protocols/${slug}`);
		const row = (await db().query.protocol.findFirst({ where: { id } }))!;
		expect(row.status).toBe("draft");
		expect(
			await db().query.protocolExport.findMany({ where: { protocolId: id } }),
		).toEqual([]);
	});
});

describe("the delete form and its confirmation page", () => {
	const confirmationPage = (slug: string, locals: object) =>
		loadDelete({
			locals,
			params: { slug },
			url: new URL(`http://localhost/protocols/${slug}/delete`),
		} as never) as Promise<unknown>;

	it("opens the confirmation page until the deletion is confirmed, and then deletes", async () => {
		const { id, slug } = await draft();
		expect(
			await redirectOf(
				submitForm(remove, { protocolId: id }, { locals: manager as never }),
			),
		).toBe(`/protocols/${slug}/delete`);
		expect(await confirmationPage(slug, manager)).toMatchObject({
			id,
			slug,
			typeName: "Board",
			publishing: false,
		});
		const confirmed = { protocolId: id, confirmed: "yes" };
		expect(
			await refusalOf(
				submitForm(
					remove,
					{ ...confirmed, version: "999" },
					{ locals: manager as never },
				),
			),
		).toBe(409);
		expect(
			await redirectOf(
				submitForm(remove, confirmed, { locals: manager as never }),
			),
		).toBe("/protocols?deleted=1");
		expect(
			await db().query.protocol.findFirst({ where: { id } }),
		).toBeUndefined();
		expect(await refusalOf(confirmationPage(slug, manager))).toBe(404);
	});

	it("gives a plugin's veto as the reason beside the button, and keeps the protocol", async () => {
		const { id } = await draft();
		const veto = vi.spyOn(hookEngine.core, "run").mockImplementation((async (
			point: string,
		) => {
			if (point === "protocol.delete") {
				throw new HookAbort((() => "Under a legal hold.") as never);
			}
		}) as never);
		try {
			const refused = await submitForm(
				remove,
				{ protocolId: id, confirmed: "yes" },
				{ locals: manager as never },
			);
			expect(refused.issues).toEqual([
				{ message: "Under a legal hold.", path: [] },
			]);
		} finally {
			veto.mockRestore();
		}
		expect(
			await db().query.protocol.findFirst({ where: { id } }),
		).toBeDefined();
	});

	it("is for managers: an editor is refused both, and a visitor signs in first", async () => {
		const { id, slug } = await draft();
		expect(
			await refusalOf(
				submitForm(
					remove,
					{ protocolId: id, confirmed: "yes" },
					{ locals: editor as never },
				),
			),
		).toBe(403);
		expect(await refusalOf(confirmationPage(slug, editor))).toBe(403);
		expect(
			await redirectOf(confirmationPage(slug, { i18n: { locale: "en" } })),
		).toContain("/login");
	});
});

describe("the extra exports of the instance's wiring", () => {
	it("prints a plugin's HTML as a PDF under the template of the type", async () => {
		const { id } = await draft();
		const deps = await instancePublishDeps("en");
		const rendered = await deps.renderExtra({
			protocolId: id,
			html: "<h1>Decision M-4</h1><p>Approved</p>",
		});
		expect(rendered.templateVersion).toBeGreaterThanOrEqual(1);
		const pdf = await readPdf(rendered.bytes);
		expect(pdf.text).toContain("Decision M-4");
		expect(pdf.text).toContain("Approved");
	});
});
