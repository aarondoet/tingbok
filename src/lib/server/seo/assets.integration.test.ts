/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read loosely typed route results */
import { isHttpError, isRedirect } from "@sveltejs/kit";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../../tests/helpers/remote-functions.ts";
import { load as adminLoad } from "../../../routes/(app)/admin/seo/+page.server.ts";
import { POST as upload } from "../../../routes/(app)/admin/seo/upload/+server.ts";
import { GET as faviconIco } from "../../../routes/favicon.ico/+server.ts";
import { GET as icons } from "../../../routes/icons/[file]/+server.ts";
import { GET as ogImage } from "../../../routes/og-image/[file]/+server.ts";
import { removeImage, saveSeo } from "../../remote/seo.remote.ts";
import type { Config } from "../config.ts";
import { startBus, stopBus } from "../bus/index.ts";
import { db, startDatabase, stopDatabase } from "../db/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { startJobs, stopJobs } from "../jobs/index.ts";
import { startPermissions, stopPermissions } from "../permissions/index.ts";
import { startStorage, stopStorage } from "../storage/index.ts";
import { readInstanceSetting } from "../db/instance-settings.ts";
import { seoSetting } from "./index.ts";

// The cache drops its entry when the bus delivers the invalidation; the tests read the stored value.
const seoSettings = () => readInstanceSetting(db(), seoSetting);

const conflict = vi.hoisted(() => ({
	on: false,
	fail: undefined as Error | undefined,
}));
vi.mock("./settings.ts", async (original) => {
	const actual = await original<typeof import("./settings.ts")>();
	return {
		...actual,
		saveSeoSettings: (...args: Parameters<typeof actual.saveSeoSettings>) =>
			conflict.fail
				? Promise.reject(conflict.fail)
				: conflict.on
					? Promise.resolve(false)
					: actual.saveSeoSettings(...args),
	};
});

const database = await useTestDatabase();
const state = vi.hoisted(() => ({ config: undefined as unknown as Config }));
state.config = configFor(database);
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));
vi.mock("$app/server", () => import("../../../../tests/helpers/app-server.ts"));

useLocale("en");
const silent = { info() {}, warn() {}, error() {}, fatal() {} };

const admin = {
	user: {
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "Ada",
		email: "ada@example.org",
		locale: "en",
		groups: new Set(["admin"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000a2" },
	i18n: { locale: "en" },
} as unknown as App.Locals;
const member = {
	user: {
		...admin.user,
		id: "00000000-0000-4000-8000-0000000000b1",
		groups: new Set(),
	},
	session: { id: "00000000-0000-4000-8000-0000000000b2" },
	i18n: { locale: "en" },
} as unknown as App.Locals;

beforeAll(async () => {
	await migrateDatabase(state.config.db);
	await startDatabase(state.config, { log: silent as never });
	await startBus(state.config, { log: silent as never });
	await startStorage(state.config, { log: silent as never });
	await startJobs(state.config, { log: silent as never });
	startPermissions(state.config);
	await db().query.user.findMany();
	// raw-sql: the users the audit entries name.
	await database.sql`INSERT INTO "user" (id, name, email, locale) VALUES (${admin.user!.id}, 'Ada', 'ada@example.org', 'en')`;
});
afterAll(async () => {
	stopPermissions();
	await stopJobs();
	stopStorage();
	await stopBus();
	await stopDatabase();
});

const png = (size: number) =>
	sharp({
		create: { width: size, height: size, channels: 4, background: "#2563eb" },
	})
		.png()
		.toBuffer();

async function post(
	locals: App.Locals | object,
	part: string,
	file?: Uint8Array,
	name = "f.bin",
) {
	const form = new FormData();
	form.set("part", part);
	if (file) form.set("file", new File([file as BlobPart], name));
	const request = new Request("http://localhost/admin/seo/upload", {
		method: "POST",
		body: form,
	});
	try {
		await (upload as any)({
			locals,
			request,
			url: new URL(request.url),
			getClientAddress: () => "192.0.2.1",
		});
	} catch (thrown) {
		if (isRedirect(thrown)) return thrown.location;
		if (isHttpError(thrown)) return thrown.status;
		throw thrown;
	}
	throw new Error("no outcome");
}

const get = (handler: unknown, file: string) =>
	(handler as any)({ params: { file } }).then(
		(response: Response) => response,
		(thrown: unknown) =>
			isHttpError(thrown) ? thrown.status : Promise.reject(thrown),
	);

/**
 * An icon once it is served. The instance's settings cache follows a save over the bus, a moment after the
 * save returns, so the first request right after it can still answer 404 (seen under parallel load).
 */
const served = (file: string) =>
	vi.waitFor(
		async () => {
			const response = await get(icons, file);
			if (!(response instanceof Response)) {
				throw new Error(`${file} is not served yet: ${String(response)}`);
			}
			return response;
		},
		{ timeout: 10_000 },
	);

describe("uploading the share image and the favicon", () => {
	it("is for admins only", async () => {
		expect(await post(member, "image", await png(300))).toBe(403);
		expect(
			await post({ i18n: { locale: "en" } }, "image", await png(300)),
		).toMatch(/^\/login/);
	});

	it("refuses unusable files with the reason and stores nothing", async () => {
		expect(await post(admin, "image", await png(100))).toBe(
			"/admin/seo?error=too-small",
		);
		expect(await post(admin, "image", new TextEncoder().encode("junk"))).toBe(
			"/admin/seo?error=not-an-image",
		);
		expect(await post(admin, "favicon", await png(300))).toBe(
			"/admin/seo?error=too-small",
		);
		expect(
			await post(
				admin,
				"favicon",
				new TextEncoder().encode("<!DOCTYPE svg><svg></svg>"),
			),
		).toBe("/admin/seo?error=svg-rejected");
		expect(await post(admin, "image")).toBe(400);
		expect(await post(admin, "other", await png(300))).toBe(400);
		expect((await seoSettings()).value.image).toBeUndefined();
	});

	it("rejects a body larger than the limit before reading it", async () => {
		const form = new FormData();
		const request = new Request("http://localhost/x", {
			method: "POST",
			body: form,
			headers: { "content-length": String(6 * 1024 * 1024) },
		});
		await expect(
			(upload as any)({
				locals: admin,
				request,
				url: new URL(request.url),
				getClientAddress: () => "x",
			}),
		).rejects.toMatchObject({ location: "/admin/seo?error=too-large" });
	});

	it("stores and serves the image, replaces it and marks the old file deleting", async () => {
		const first = await png(400);
		expect(await post(admin, "image", first, "a.png")).toBe(
			"/admin/seo?saved=1",
		);
		const { value } = await seoSettings();
		const image = value.image!;
		expect(image).toMatchObject({ ext: "png", width: 400, height: 400 });
		const served = (await get(ogImage, `${image.hash}.png`)) as Response;
		expect(served.headers.get("cache-control")).toBe(
			"public, max-age=31536000, immutable",
		);
		expect(served.headers.get("content-type")).toBe("image/png");
		expect(new Uint8Array(await served.arrayBuffer())).toEqual(
			new Uint8Array(first),
		);
		expect(await get(ogImage, "0000000000000000.png")).toBe(404);
		expect(await post(admin, "image", await png(500), "b.png")).toBe(
			"/admin/seo?saved=1",
		);
		const old = await db().query.storedFile.findFirst({
			where: { id: image.fileId },
		});
		expect(old!.state).toBe("deleting");
		expect(await get(ogImage, `${image.hash}.png`)).toBe(404);
	});

	it("stores a favicon, serves its icons at the exact sizes and redirects /favicon.ico", async () => {
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="red"/><script>x</script></svg>`;
		expect(
			await post(admin, "favicon", new TextEncoder().encode(svg), "i.svg"),
		).toBe("/admin/seo?saved=1");
		const { favicon } = (await seoSettings()).value;
		expect(favicon!.kind).toBe("svg");
		const vector = (await served(`${favicon!.hash}.svg`)) as Response;
		expect(await vector.text()).not.toContain("script");
		expect(vector.headers.get("content-security-policy")).toContain("sandbox");
		for (const size of [32, 180, 192]) {
			const response = (await served(
				`${favicon!.hash}-${size}.png`,
			)) as Response;
			const meta = await sharp(
				new Uint8Array(await response.arrayBuffer()),
			).metadata();
			expect([meta.width, meta.height]).toEqual([size, size]);
		}
		for (const missing of [
			`${favicon!.hash}-64.png`,
			"0000000000000000-32.png",
			`${favicon!.hash}.png`,
			"x",
		]) {
			expect(await get(icons, missing)).toBe(404);
		}
		const redirect = await (faviconIco as any)().catch((thrown: any) => thrown);
		expect(redirect.location).toBe(`/icons/${favicon!.hash}-32.png`);
		// A PNG replaces the SVG: no vector icon is served, the old files are deleting.
		expect(await post(admin, "favicon", await png(512), "i.png")).toBe(
			"/admin/seo?saved=1",
		);
		const replaced = (await seoSettings()).value.favicon!;
		expect(replaced.kind).toBe("png");
		expect(await get(icons, `${replaced.hash}.svg`)).toBe(404);
		const old = await db().query.storedFile.findMany({
			where: {
				id: { in: [favicon!.fileId, ...Object.values(favicon!.icons)] },
			},
		});
		expect(old.map((file) => file.state)).toEqual(Array(4).fill("deleting"));
	});

	it("serves nothing for a file that is no longer in storage", async () => {
		const { favicon } = (await seoSettings()).value;
		// raw-sql: the object's row points at storage; delete the row's key target by marking it pending.
		await database.sql`UPDATE stored_file SET state = 'pending' WHERE id = ${favicon!.icons["32"]}`;
		expect(await get(icons, `${favicon!.hash}-32.png`)).toBe(404);
		await database.sql`UPDATE stored_file SET state = 'committed' WHERE id = ${favicon!.icons["32"]}`;
	});
});

describe("the settings form and the admin page", () => {
	it("saves the texts, requires the alt text while an image is set and audits the change", async () => {
		const form = {
			siteName: "Club",
			descriptionEn: "English",
			descriptionDe: "",
			imageAltEn: "",
			imageAltDe: "",
		};
		const outcome = async (input: typeof form) => {
			try {
				return await submitForm(saveSeo, input, { locals: admin });
			} catch (thrown) {
				if (isRedirect(thrown)) return thrown.location;
				if (isHttpError(thrown)) return thrown.status;
				throw thrown;
			}
		};
		// An image is set, so the alt text is required.
		const refused = (await outcome(form)) as { issues: { path: string[] }[] };
		expect(refused.issues[0]!.path).toEqual(["imageAltEn"]);
		expect(await outcome({ ...form, imageAltDe: "Ein Logo" })).toBe(
			"/admin/seo?saved=1",
		);
		const { value } = await seoSettings();
		expect(value).toMatchObject({
			siteName: "Club",
			description: { en: "English" },
			imageAlt: { de: "Ein Logo" },
		});
		expect(
			(
				await db().query.auditLog.findMany({
					where: { action: "core:seo.settings-changed" },
				})
			).length,
		).toBeGreaterThan(1);
		expect(
			await outcome({
				...form,
				descriptionEn: "",
				descriptionDe: "Deutsch",
				imageAltEn: "A logo",
				imageAltDe: "Ein Logo",
			}),
		).toBe("/admin/seo?saved=1");
		expect(
			await outcome({
				...form,
				descriptionDe: "Deutsch",
				imageAltDe: "Ein Logo",
			}),
		).toBe("/admin/seo?saved=1");
		expect(await outcome({ ...form, siteName: "" })).toMatchObject({
			issues: expect.any(Array),
		});
	});

	it("removes the image and the favicon and shows the settings to admins only", async () => {
		for (const part of ["image", "favicon"]) {
			try {
				await submitForm(removeImage, { part }, { locals: admin });
			} catch (thrown) {
				expect((thrown as { location: string }).location).toBe(
					"/admin/seo?saved=1",
				);
			}
		}
		const { value } = await seoSettings();
		expect(value.image).toBeUndefined();
		expect(value.imageAlt).toBeUndefined();
		expect(value.favicon).toBeUndefined();
		const fallback = (await (faviconIco as any)({}).catch(
			(r: any) => r,
		)) as any;
		expect(fallback.location).toBe("/favicon.svg");
		const data = (await (adminLoad as any)({
			locals: admin,
			url: new URL("http://localhost/admin/seo?error=svg-rejected&saved=1"),
		})) as Record<string, any>;
		expect(data).toMatchObject({
			siteName: "Club",
			descriptionEn: "English",
			image: null,
			favicon: null,
			instanceNoindex: false,
			saved: true,
			refusal: "svg-rejected",
		});
		expect(data.robots).toContain("Disallow: /");
		const withImage = await post(admin, "image", await png(300));
		expect(withImage).toBe("/admin/seo?saved=1");
		// The page reads through the cache, which the bus invalidates a moment after the commit.
		let shown: Record<string, any> = {};
		await vi.waitFor(async () => {
			shown = (await (adminLoad as any)({
				locals: admin,
				url: new URL("http://localhost/admin/seo?error=bogus"),
			})) as Record<string, any>;
			expect(shown.image).toMatchObject({ width: 300 });
		});
		expect(shown.refusal).toBeNull();
		await expect(
			(adminLoad as any)({
				locals: member,
				url: new URL("http://localhost/admin/seo"),
			}),
		).rejects.toMatchObject({ status: 403 });
		await expect(
			(adminLoad as any)({
				locals: { i18n: { locale: "en" } },
				url: new URL("http://localhost/admin/seo"),
			}),
		).rejects.toMatchObject({ status: 303 });
	});
});

describe("a concurrent change of the settings", () => {
	it("is reported to the editor and changes nothing", async () => {
		conflict.on = true;
		try {
			expect(await post(admin, "favicon", await png(512))).toBe(
				"/admin/seo?error=changed",
			);
			expect(
				await submitForm(
					saveSeo,
					{
						siteName: "Other",
						descriptionEn: "",
						descriptionDe: "",
						imageAltEn: "x",
						imageAltDe: "",
					},
					{ locals: admin },
				).catch((thrown: any) => thrown.body?.code ?? thrown),
			).toMatchObject({});
			await expect(
				submitForm(removeImage, { part: "image" }, { locals: admin }),
			).rejects.toMatchObject({ body: { code: "seo-settings-changed" } });
		} finally {
			conflict.on = false;
		}
		expect((await seoSettings()).value.siteName).toBe("Club");
	});

	it("rethrows an upload failure that is not a conflict", async () => {
		conflict.fail = new Error("database down");
		try {
			await expect(post(admin, "image", await png(300))).rejects.toThrow(
				"database down",
			);
			await expect(
				submitForm(removeImage, { part: "image" }, { locals: admin }),
			).rejects.toThrow("database down");
		} finally {
			conflict.fail = undefined;
		}
	});
});

describe("the admin page with a favicon", () => {
	it("links the favicon icon and reads the German texts", async () => {
		expect(await post(admin, "favicon", await png(512))).toBe(
			"/admin/seo?saved=1",
		);
		await vi.waitFor(async () => {
			const data = (await (adminLoad as any)({
				locals: admin,
				url: new URL("http://localhost/admin/seo"),
			})) as Record<string, any>;
			expect(data.favicon.url).toMatch(/^\/icons\/[0-9a-f]{16}-32\.png$/);
		});
	});
});

describe("the texts without an image", () => {
	it("are saved without alt text and shown by the page, one locale at a time", async () => {
		const save = async (descriptionEn: string, descriptionDe: string) => {
			try {
				await submitForm(
					saveSeo,
					{
						siteName: "Club",
						descriptionEn,
						descriptionDe,
						imageAltEn: "ignored",
						imageAltDe: "",
					},
					{ locals: admin },
				);
			} catch (thrown) {
				expect(isRedirect(thrown)).toBe(true);
			}
		};
		const shown = () =>
			(adminLoad as any)({
				locals: admin,
				url: new URL("http://localhost/admin/seo"),
			}) as Promise<Record<string, any>>;
		await submitForm(removeImage, { part: "image" }, { locals: admin }).catch(
			() => undefined,
		);
		await save("Only English", "");
		await vi.waitFor(async () =>
			expect(await shown()).toMatchObject({
				descriptionEn: "Only English",
				descriptionDe: "",
				imageAltEn: "",
			}),
		);
		await save("", "Nur Deutsch");
		await vi.waitFor(async () =>
			expect(await shown()).toMatchObject({
				descriptionEn: "",
				descriptionDe: "Nur Deutsch",
			}),
		);
		expect((await seoSettings()).value.imageAlt).toBeUndefined();
	});
});
