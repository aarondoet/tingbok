/*
 * The PDF template admin: who may call it, the versions each change creates, the assets, the
 * assignment to a meeting type and the template an export resolves.
 */
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import {
	callRemote,
	submitForm,
} from "../../../tests/helpers/remote-functions.ts";
import { POST as uploadAsset } from "../../routes/(app)/admin/templates/[id]/assets/+server.ts";
import { db, startDatabase, stopDatabase } from "../server/db/index.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { meetingType, storedFile, user } from "../server/db/schema/index.ts";
import { DEFAULT_TEMPLATE } from "../server/pdf/default-template.ts";
import {
	assetMatchesSignature,
	assetNameFromFile,
	addAsset,
	assetUrls,
	getTemplate,
	listTemplates,
	resolveTemplate,
} from "../server/pdf/templates.ts";
import {
	startPermissions,
	stopPermissions,
} from "../server/permissions/index.ts";
import { startStorage, stopStorage, storage } from "../server/storage/index.ts";
import {
	create,
	preview,
	remove,
	removeAssetForm,
	reset,
	save,
} from "./templates.remote.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));
const state = vi.hoisted(() => ({ config: undefined as never }));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
state.config = config as never;
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

const person = (id: string, name: string, groups: string[]) => ({
	user: {
		id,
		name,
		email: `${name.toLowerCase()}@example.org`,
		locale: "en",
		groups: new Set(groups),
	},
	session: { id: `${id.slice(0, -1)}f` },
	i18n: { locale: "en" },
});
const admin = person("00000000-0000-4000-8000-0000000000a1", "Ada", [
	config.auth.groups.adminGroup,
]);
const chair = person("00000000-0000-4000-8000-0000000000c1", "Cleo", ["chair"]);

// A 1x1 PNG.
const PNG = Uint8Array.from(
	Buffer.from(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHKdm7wAAAABJRU5ErkJggg==",
		"base64",
	),
);

let typeId = "";

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startStorage(config, { log: silent as never });
	startPermissions(config);
	await db().insert(user).values({
		id: admin.user.id,
		name: "Ada",
		email: "ada@example.org",
		locale: "en",
	});
	const [type] = await db()
		.insert(meetingType)
		.values({ name: "Board", shortName: "BRD" })
		.returning({ id: meetingType.id });
	typeId = type!.id;
});
afterAll(async () => {
	stopPermissions();
	stopStorage();
	await stopDatabase();
});

/** Selects the template of the test type (null: the default). */
async function select(templateId: string | null): Promise<void> {
	await db()
		.update(meetingType)
		.set({ templateId })
		.where(eq(meetingType.id, typeId));
}

/** The id a redirect to the editor names. */
async function created(name: string): Promise<string> {
	try {
		await submitForm(create, { name }, { locals: admin as never });
	} catch (thrown) {
		if (isRedirect(thrown)) return thrown.location.split("/").pop()!;
		throw thrown;
	}
	throw new Error("expected a redirect");
}

async function redirectOf(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
	} catch (thrown) {
		if (isRedirect(thrown)) return thrown.location;
		throw thrown;
	}
	throw new Error("expected a redirect");
}

async function statusOf(promise: Promise<unknown>): Promise<number> {
	try {
		await promise;
	} catch (thrown) {
		if (isHttpError(thrown)) return thrown.status;
		throw thrown;
	}
	throw new Error("expected a refusal");
}

function upload(
	id: string,
	file: File | string,
	name?: string,
	locals: unknown = admin,
) {
	const body = new FormData();
	body.set("file", file);
	if (name !== undefined) body.set("name", name);
	return uploadAsset({
		locals,
		params: { id },
		request: new Request("http://localhost/", { method: "POST", body }),
		url: new URL("http://localhost/admin/templates/x/assets"),
		getClientAddress: () => "192.0.2.1",
	} as never) as Promise<unknown>;
}

const png = (name: string, type = "image/png", bytes: Uint8Array = PNG) =>
	new File([bytes as BlobPart], name, { type });

describe("who may manage templates", () => {
	it("refuses everyone but admins, and anonymous callers", async () => {
		const id = "00000000-0000-4000-8000-000000000001";
		const texts = { html: "", css: "", header: "", footer: "" };
		const calls = [
			() =>
				submitForm(
					save,
					{ id, name: "X", ...texts },
					{ locals: chair as never },
				),
			() => submitForm(reset, { id }, { locals: chair as never }),
			() => submitForm(remove, { id }, { locals: chair as never }),
			() =>
				submitForm(
					removeAssetForm,
					{ id, name: "a" },
					{ locals: chair as never },
				),
		];
		for (const call of calls) expect(await statusOf(call())).toBe(403);
		expect(
			await statusOf(
				submitForm(create, { name: "X" }, { locals: chair as never }),
			),
		).toBe(403);
		expect(await statusOf(submitForm(create, { name: "X" }))).toBe(401);
		expect(
			await statusOf(
				callRemote(
					preview,
					{ id: "00000000-0000-4000-8000-000000000001", ...DEFAULT_TEMPLATE },
					{ locals: chair as never },
				),
			),
		).toBe(403);
		expect(await statusOf(upload("x", "text", undefined, chair))).toBe(403);
	});
});

describe("templates and their versions", () => {
	it("creates a template with the default texts as version 2 or later", async () => {
		const id = await created("Board template");
		const view = (await getTemplate(db(), id))!;
		expect(view.name).toBe("Board template");
		expect(view.version).toBeGreaterThanOrEqual(2);
		expect(view.texts).toEqual({
			html: DEFAULT_TEMPLATE.html,
			css: DEFAULT_TEMPLATE.css,
			header: DEFAULT_TEMPLATE.header,
			footer: DEFAULT_TEMPLATE.footer,
		});
		expect(
			await getTemplate(db(), "00000000-0000-4000-8000-000000000009"),
		).toBeUndefined();
	});

	it("reports a taken name and a bad name as problems of the field", async () => {
		await created("Unique");
		const taken = await submitForm(
			create,
			{ name: "Unique" },
			{ locals: admin as never },
		);
		expect(taken.issues).toMatchObject([
			{ path: ["name"], message: "Another template already has this name." },
		]);
		const outcome = await submitForm(
			create,
			{ name: "  " },
			{ locals: admin as never },
		);
		expect(outcome.issues![0]!.path).toEqual(["name"]);
	});

	it("saves every change as a new version, keeping the older ones", async () => {
		const id = await created("Versions");
		const first = (await getTemplate(db(), id))!;
		const texts = {
			html: "<p>{{ protocol.title }}</p>",
			css: "p{}",
			header: "H",
			footer: "F",
		};
		const where = await redirectOf(
			submitForm(
				save,
				{ id, name: "Versions 2", ...texts },
				{ locals: admin as never },
			),
		);
		expect(where).toBe(`/admin/templates/${id}?saved=1`);
		const second = (await getTemplate(db(), id))!;
		expect(second.name).toBe("Versions 2");
		expect(second.texts).toEqual(texts);
		expect(second.version).toBeGreaterThan(first.version);
		expect(second.versions.map((v) => v.version)).toEqual([
			second.version,
			first.version,
		]);
		// A name another template has is a problem of the field, and nothing is saved.
		const taken = await submitForm(
			save,
			{ id, name: "Unique", ...texts },
			{ locals: admin as never },
		);
		expect(taken.issues).toMatchObject([
			{ path: ["name"], message: "Another template already has this name." },
		]);
		expect((await getTemplate(db(), id))!.version).toBe(second.version);
		// A missing template is a 404.
		expect(
			await statusOf(
				submitForm(
					save,
					{ id: "00000000-0000-4000-8000-000000000009", name: "Z", ...texts },
					{ locals: admin as never },
				),
			),
		).toBe(404);
	});

	it("reports a Liquid syntax error as a problem of the field and saves nothing", async () => {
		const id = await created("Broken");
		const before = (await getTemplate(db(), id))!;
		const outcome = await submitForm(
			save,
			{
				id,
				name: "Broken",
				html: "x",
				css: "",
				header: "{% if %}",
				footer: "",
			},
			{ locals: admin as never },
		);
		expect(outcome.issues![0]!.path).toEqual(["header"]);
		expect((await getTemplate(db(), id))!.version).toBe(before.version);
	});

	it("resets to the default texts as a new version", async () => {
		const id = await created("Reset");
		await redirectOf(
			submitForm(
				save,
				{ id, name: "Reset", html: "mine", css: "", header: "", footer: "" },
				{ locals: admin as never },
			),
		);
		expect(
			await redirectOf(submitForm(reset, { id }, { locals: admin as never })),
		).toBe(`/admin/templates/${id}?reset=1`);
		expect((await getTemplate(db(), id))!.texts.html).toBe(
			DEFAULT_TEMPLATE.html,
		);
		expect(
			await statusOf(
				submitForm(
					reset,
					{ id: "00000000-0000-4000-8000-000000000009" },
					{ locals: admin as never },
				),
			),
		).toBe(404);
	});

	it("lists the templates with the types that use them", async () => {
		const id = await created("Listed");
		await select(id);
		const { templates, types } = await listTemplates(db());
		expect(templates.find((t) => t.id === id)!.usedBy).toEqual(["Board"]);
		expect(types.find((t) => t.id === typeId)!.templateId).toBe(id);
		await select(null);
		expect((await listTemplates(db())).types[0]!.templateId).toBeNull();
	});
});

describe("assets", () => {
	it("stores an asset as a new version and offers it to the template as a data URL", async () => {
		const id = await created("Assets");
		const before = (await getTemplate(db(), id))!;
		expect(await redirectOf(upload(id, png("My Logo.png")))).toBe(
			`/admin/templates/${id}?saved=1`,
		);
		const view = (await getTemplate(db(), id))!;
		expect(view.version).toBeGreaterThan(before.version);
		expect(view.assets).toEqual([
			{ name: "my_logo", mime: "image/png", size: PNG.length },
		]);
		await redirectOf(upload(id, png("x.png"), "logo"));
		await select(id);
		const { template, version } = await resolveTemplate(
			db(),
			storage(),
			typeId,
		);
		expect(version).toBe((await getTemplate(db(), id))!.version);
		expect(template.assets!.logo).toBe(
			`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`,
		);
		expect(Object.keys(template.assets!).sort()).toEqual(["logo", "my_logo"]);
	});

	it("keeps the assets when the texts are saved, and removes one as a new version", async () => {
		const id = await created("Keep");
		await redirectOf(upload(id, png("a.png")));
		await redirectOf(
			submitForm(
				save,
				{ id, name: "Keep", html: "h", css: "", header: "", footer: "" },
				{ locals: admin as never },
			),
		);
		expect((await getTemplate(db(), id))!.assets.map((a) => a.name)).toEqual([
			"a",
		]);
		await redirectOf(submitForm(reset, { id }, { locals: admin as never }));
		expect((await getTemplate(db(), id))!.assets.map((a) => a.name)).toEqual([
			"a",
		]);
		await redirectOf(
			submitForm(
				removeAssetForm,
				{ id, name: "a" },
				{ locals: admin as never },
			),
		);
		expect((await getTemplate(db(), id))!.assets).toEqual([]);
		expect(
			await statusOf(
				submitForm(
					removeAssetForm,
					{ id, name: "a" },
					{ locals: admin as never },
				),
			),
		).toBe(404);
	});

	it("stores an SVG asset as its sanitised text, and refuses an SVG that cannot be read safely", async () => {
		const id = await created("Sanitised");
		const svg = (text: string) =>
			new File([text], "mark.svg", { type: "image/svg+xml" });
		expect(
			await redirectOf(
				upload(
					id,
					svg(
						'<svg xmlns="http://www.w3.org/2000/svg" onload="steal()"><script>steal()</script><rect width="4" height="4"/></svg>',
					),
				),
			),
		).toBe(`/admin/templates/${id}?saved=1`);
		await select(id);
		const { template } = await resolveTemplate(db(), storage(), typeId);
		const stored = Buffer.from(
			template.assets!.mark.split(",")[1]!,
			"base64",
		).toString("utf8");
		expect(stored).toContain("<rect");
		expect(stored).not.toMatch(/script|onload|steal/);
		expect(
			await statusOf(
				upload(id, svg('<!DOCTYPE svg [<!ENTITY x "y">]><svg></svg>')),
			),
		).toBe(415);
		expect(await statusOf(upload(id, svg("<svg><rect></svg>")))).toBe(415);
		expect(
			await statusOf(
				upload(
					id,
					new File([new Uint8Array([0xff, 0xfe, 0x3c])], "bad.svg", {
						type: "image/svg+xml",
					}),
				),
			),
		).toBe(415);
		expect(
			await statusOf(
				upload(id, svg(`<svg>${"a".repeat(2 * 1024 * 1024)}</svg>`)),
			),
		).toBe(413);
	});

	it("refuses a wrong type, a wrong content, a large file and bad requests", async () => {
		const id = await created("Refusals");
		expect(await statusOf(upload(id, png("a.pdf", "application/pdf")))).toBe(
			415,
		);
		expect(
			await statusOf(
				upload(id, png("a.png", "image/png", new Uint8Array([1, 2, 3]))),
			),
		).toBe(415);
		expect(
			await statusOf(
				upload(id, png("a.woff2", "font/woff2", new Uint8Array([1, 2, 3]))),
			),
		).toBe(415);
		expect(
			await statusOf(
				upload(
					id,
					png("big.png", "image/png", new Uint8Array(2 * 1024 * 1024 + 1)),
				),
			),
		).toBe(413);
		expect(await statusOf(upload(id, "not a file"))).toBe(400);
		expect(await statusOf(upload(id, png("a.png"), "Bad Name"))).toBe(400);
		expect(await statusOf(upload("nope", png("a.png")))).toBe(404);
		expect(
			await statusOf(
				upload("00000000-0000-4000-8000-000000000009", png("a.png")),
			),
		).toBe(404);
		expect(await redirectOf(upload(id, png("a.png"), undefined, {}))).toContain(
			"/login",
		);
		// Refused uploads leave no committed file behind.
		const files = await db().query.storedFile.findMany({
			where: { kind: "template-asset", state: "committed" },
		});
		expect(files.some((f) => f.size === 3)).toBe(false);
	});

	it("accepts fonts and SVG by their first bytes", () => {
		expect(assetMatchesSignature("font/woff2", Buffer.from("wOF2xxxx"))).toBe(
			true,
		);
		expect(assetMatchesSignature("font/woff", Buffer.from("wOFFxxxx"))).toBe(
			true,
		);
		expect(assetMatchesSignature("font/woff", Buffer.from("nope"))).toBe(false);
		expect(
			assetMatchesSignature("image/svg+xml", Buffer.from("<svg></svg>")),
		).toBe(true);
		expect(assetMatchesSignature("image/svg+xml", Buffer.from("hello"))).toBe(
			false,
		);
		expect(assetMatchesSignature("image/png", Buffer.from("x"))).toBe(true);
	});

	it("derives names from file names", () => {
		expect(assetNameFromFile("My Logo.PNG")).toBe("my_logo");
		expect(assetNameFromFile("2024.png")).toBe("a2024");
		expect(assetNameFromFile("noext")).toBe("noext");
		expect(assetNameFromFile("x".repeat(60) + ".png")).toHaveLength(40);
	});
});

describe("deleting a template", () => {
	it("removes its versions, frees the types and hands its files to the cleanup", async () => {
		const id = await created("Doomed");
		await redirectOf(upload(id, png("a.png")));
		await redirectOf(upload(id, png("b.png")));
		await select(id);
		expect(
			await redirectOf(submitForm(remove, { id }, { locals: admin as never })),
		).toBe("/admin/templates?deleted=1");
		expect(await getTemplate(db(), id)).toBeUndefined();
		const type = await db().query.meetingType.findFirst({
			where: { id: typeId },
		});
		expect(type!.templateId).toBeNull();
		const deleting = await db().query.storedFile.findMany({
			where: { kind: "template-asset", state: "deleting" },
		});
		expect(deleting.length).toBeGreaterThanOrEqual(2);
		expect(
			await statusOf(submitForm(remove, { id }, { locals: admin as never })),
		).toBe(404);
	});
});

describe("resolving the template of a type", () => {
	it("is the built-in default, version 1, for a type without a template", async () => {
		expect(await resolveTemplate(db(), storage(), typeId)).toEqual({
			template: DEFAULT_TEMPLATE,
			version: 1,
		});
		expect(
			(
				await resolveTemplate(
					db(),
					storage(),
					"00000000-0000-4000-8000-000000000009",
				)
			).version,
		).toBe(1);
	});

	it("leaves out an asset whose file is gone from storage", async () => {
		const id = await created("Gone");
		await redirectOf(upload(id, png("a.png")));
		await select(id);
		const [file] = await db()
			.select({ key: storedFile.storageKey })
			.from(storedFile)
			.where(
				and(
					eq(storedFile.kind, "template-asset"),
					eq(storedFile.state, "committed"),
				),
			)
			.orderBy(desc(storedFile.createdAt))
			.limit(1);
		await storage().delete(file!.key);
		expect(
			(await resolveTemplate(db(), storage(), typeId)).template.assets,
		).toEqual({});
	});
});

describe("the preview", () => {
	const hooks = undefined;
	it("renders the sample protocol with the texts, and reports template errors", async () => {
		void hooks;
		const id = await created("Preview");
		const run = (texts: Record<string, string>) =>
			callRemote<{
				ok: boolean;
				html?: string;
				part?: string;
				message?: string;
			}>(
				preview,
				{ id, html: "", css: "", header: "", footer: "", ...texts },
				{ locals: admin as never },
			);
		const ok = await run({
			html: "<h1>{{ protocol.title }}</h1>{{ intro }}{% for item in agenda %}<i>{{ item.title }}</i>{% endfor %}",
			header: "HEAD",
			footer: "FOOT",
		});
		expect(ok.ok).toBe(true);
		expect(ok.html).toContain("Sample 2026-01-15");
		expect(ok.html).toContain("<i>Budget</i>");
		expect(ok.html).toContain("HEAD");
		expect(ok.html).toContain("FOOT");
		expect(await run({ html: "{% if %}" })).toMatchObject({
			ok: false,
			part: "html",
		});
		expect(await run({ html: "{% render 'x' %}" })).toMatchObject({
			ok: false,
			part: "render",
		});
	});
});

describe("reading assets", () => {
	it("passes on a storage error other than a missing file", async () => {
		const broken = {
			get: async () => {
				throw new Error("disk on fire");
			},
		};
		await expect(
			assetUrls(broken as never, [
				{ name: "a", file: { storageKey: "k", mime: "image/png" } },
			]),
		).rejects.toThrow("disk on fire");
	});
});

describe("more refusals", () => {
	it("previews a template that no longer exists without assets", async () => {
		const result = await callRemote<{ ok: boolean }>(
			preview,
			{
				id: "00000000-0000-4000-8000-000000000009",
				html: "x",
				css: "",
				header: "",
				footer: "",
			},
			{ locals: admin as never },
		);
		expect(result.ok).toBe(true);
	});

	it("passes on a storage error while an asset is written", async () => {
		const id = await created("Broken disk");
		await expect(
			addAsset(
				{
					database: db(),
					storage: {
						put: async () => {
							throw new Error("disk on fire");
						},
					} as never,
					pendingGraceSeconds: 60,
					clock: () => Temporal.Now.instant(),
				},
				{
					templateId: id,
					name: "a",
					declaredMime: "image/png",
					body: (async function* () {
						yield PNG;
					})(),
				},
				{
					actor: { kind: "system" },
					request: {},
					clock: () => Temporal.Now.instant(),
				},
			),
		).rejects.toThrow("disk on fire");
	});
});
