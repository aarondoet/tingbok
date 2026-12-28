/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read loosely typed page data and JSON-LD */
import { eq } from "drizzle-orm";
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import type { Config } from "../config.ts";
import {
	ALL_INTERNAL_MARKERS,
	PUBLIC_MARKER,
	SOURCE_FIXTURE,
} from "../../../../tests/confidentiality/fixtures.ts";
import { redactInternal } from "#lib/syntax/access.ts";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { load as publicLoad } from "../../../routes/p/[type]/[slug]/+page.server.ts";
import { GET as robotsGET } from "../../../routes/robots.txt/+server.ts";
import { GET as sitemapGET } from "../../../routes/sitemap.xml/+server.ts";
import { GET as protocolSitemapGET } from "../../../routes/sitemaps/protocols-[n].xml/+server.ts";
import { GET as pluginSitemapGET } from "../../../routes/sitemaps/[ns]/[name]/[file]/+server.ts";
import {
	hookEngine,
	registrations,
	setActivePlugins,
} from "../../plugin-runtime/instance.ts";
import { startPluginActivation } from "../../plugin-runtime/live.ts";
import { startBus, stopBus } from "../bus/index.ts";
import { db, startDatabase, stopDatabase, transaction } from "../db/index.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { meetingType, protocol } from "../db/schema/index.ts";
import { startPermissions, stopPermissions } from "../permissions/index.ts";
import { startJobs, stopJobs } from "../jobs/index.ts";
import { startStorage, stopStorage } from "../storage/index.ts";
import {
	appPageSeo,
	downloadRobotsOf,
	instanceNoindex,
	instanceIndexing,
	saveSettings,
	seoSettings,
	sitemapDeps,
} from "./index.ts";
import { pluginSeo } from "./plugin.ts";
import { protocolSitemap } from "./sitemap.ts";
import { setProtocolIndexing } from "./protocol-setting.ts";

const database = await useTestDatabase();
const state = vi.hoisted(() => ({ config: undefined as unknown as Config }));
state.config = configFor(database);
vi.mock("#lib/server/startup.ts", () => ({ config: () => state.config }));
vi.mock("$app/server", () => import("../../../../tests/helpers/app-server.ts"));

useLocale("en");

const silent = { info() {}, warn() {}, error() {}, fatal() {} };
const anonymous = { i18n: { locale: "en" } } as unknown as App.Locals;
const PLUGIN = "fixture:seo" as PluginId;

let typeId: string;
let counter = 0;

/** A published protocol of the open type, with public agenda titles. */
async function published(over: { indexing?: string } = {}) {
	counter += 1;
	const slug = `ob-2027-02-${String(counter).padStart(2, "0")}`;
	// raw-sql: a published protocol with its frozen public text, as publishing leaves it.
	const [row] = await database.sql`
		INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown,
			published_markdown_public, indexing, starts_at_local)
		VALUES (${slug}, ${typeId}, 'published', now(), now(), 'x', ${"---\ntitle: Annual meeting\nlocation: Room 1\n---\n\n## Budget\n"},
			${over.indexing ?? "inherit"}, '2027-02-01 19:00:00') RETURNING id`;
	await database.sql`INSERT INTO agenda_item (protocol_id, position, title, anchor, start_offset)
		VALUES (${row!.id}, 0, 'Budget', 'budget', 0)`;
	return { id: row!.id as string, slug };
}

async function page(slug: string) {
	const headers: Record<string, string> = {};
	const data = (await (
		publicLoad as unknown as (e: unknown) => Promise<Record<string, any>>
	)({
		locals: anonymous,
		params: { type: "ob", slug },
		setHeaders: (h: Record<string, string>) => Object.assign(headers, h),
	})) as Record<string, any>;
	return { data, headers };
}

const get = (
	handler: unknown,
	params: Record<string, string> = {},
	headers: HeadersInit = {},
) =>
	(handler as (e: unknown) => Promise<Response>)({
		request: new Request("http://localhost/x", { headers }),
		params,
	});

async function setType(values: Partial<typeof meetingType.$inferInsert>) {
	await db().update(meetingType).set(values).where(eq(meetingType.id, typeId));
}

beforeAll(async () => {
	await migrateDatabase(state.config.db);
	await startDatabase(state.config, { log: silent as never });
	await startBus(state.config, { log: silent as never });
	await startStorage(state.config, { log: silent as never });
	await startJobs(state.config, { log: silent as never });
	startPermissions(state.config);
	// The public page's ETag carries the epoch of the activation.
	await startPluginActivation();
	setActivePlugins([]);
	const [type] = await db()
		.insert(meetingType)
		.values({
			name: "Open board",
			shortName: "OB",
			anonymousRead: true,
			fields: [
				{
					key: "location",
					label: { en: "Location" },
					kind: "text",
					required: false,
				},
			],
		})
		.returning({ id: meetingType.id });
	typeId = type!.id;
});
afterEach(async () => {
	setActivePlugins([]);
	registrations.forget(PLUGIN);
	hookEngine.removePlugin(PLUGIN);
	await setType({ indexing: "inherit" });
	await db().update(protocol).set({ indexing: "inherit" });
});
afterAll(async () => {
	stopPermissions();
	stopStorage();
	await stopJobs();
	await stopBus();
	await stopDatabase();
});

describe("what plugins read about search engines and the site", () => {
	const seo = pluginSeo({
		decision: () => ({
			database: db(),
			hooks: hookEngine.core,
			instanceNoindex: instanceNoindex(),
		}),
		settings: seoSettings,
	});

	it("is the decision of the page itself, for a protocol and for a plugin's page", async () => {
		const { id } = await published();
		const hidden = await published({ indexing: "noindex" });
		const ask = (protocolId: string) =>
			seo.indexing({ kind: "protocol", protocolId, typeId });
		expect(await ask(id)).toEqual({ index: true, source: "instance" });
		expect(await ask(hidden.id)).toEqual({ index: false, source: "protocol" });
		await setType({ indexing: "noindex" });
		expect(await ask(id)).toEqual({ index: false, source: "type" });
		const page = {
			kind: "plugin-page",
			pluginId: PLUGIN,
			path: "/p/x/fixture/seo/hello",
		} as const;
		expect(await seo.indexing(page)).toEqual({
			index: true,
			source: "instance",
		});
		setActivePlugins([PLUGIN]);
		hookEngine.hooksFor(PLUGIN).resolve("seo.indexing", () => "noindex");
		expect(await seo.indexing(page)).toEqual({
			index: false,
			source: "plugin",
		});
	});

	it("does not index a protocol that is gone", async () => {
		expect(
			await seo.indexing({
				kind: "protocol",
				protocolId: "00000000-0000-7000-8000-00000000dead",
				typeId,
			}),
		).toEqual({ index: false, source: "protocol" });
	});

	it("gives the site's name", async () => {
		const { value } = await seoSettings();
		expect(await seo.site()).toEqual({ name: value.siteName });
	});
});

describe("the start and the sign-in page", () => {
	it("carry the links a plugin adds, and stay noindex", async () => {
		const read = () => appPageSeo("start", { locale: "en", path: "/" });
		expect(await read()).toMatchObject({ links: [], title: undefined });
		setActivePlugins([PLUGIN]);
		const link = {
			rel: "alternate",
			type: "application/atom+xml",
			href: "https://t.example.org/atom.xml",
		};
		const pages: unknown[] = [];
		hookEngine
			.hooksFor(PLUGIN)
			.wrap("seo.head", async (next, { page: asked }) => {
				pages.push(asked);
				return { ...((await next()) as object), links: [link] };
			});
		expect(await read()).toMatchObject({
			links: [link],
			robots: "noindex, nofollow",
		});
		expect(pages).toEqual([{ kind: "app-page", page: "start" }]);
	});
});

describe("the public page", () => {
	it("carries the full head and index, follow by default, without body text", async () => {
		const { slug } = await published();
		const { data, headers } = await page(slug);
		expect(headers["x-robots-tag"]).toBe("index, follow");
		expect(data.seo.title).toBe("Annual meeting · Tingbok");
		expect(data.seo.robots).toBe("index, follow");
		expect(data.seo.description).toBe(
			"Minutes of Open board, 2027-02-01 19:00 · 1 agenda item: Budget",
		);
		const graph = JSON.parse(data.seo.jsonLd)["@graph"];
		expect(graph.find((n: any) => n["@type"] === "Event").location).toEqual({
			"@type": "Place",
			name: "Room 1",
		});
	});

	it.each<[string, { protocol?: string; type?: string }]>([
		["the protocol", { protocol: "noindex" }],
		["the type", { type: "noindex" }],
	])(
		"hides itself from search engines by the %s's setting, keeping the metadata",
		async (_name, levels) => {
			const { slug } = await published({ indexing: levels.protocol });
			if (levels.type) await setType({ indexing: "noindex" });
			const { data, headers } = await page(slug);
			expect(headers["x-robots-tag"]).toBe("noindex, nofollow");
			expect(data.seo.robots).toBe("noindex, nofollow");
			expect(data.seo.jsonLd).toContain('"Report"');
			expect(data.seo.tags).toContainEqual({
				property: "og:type",
				content: "article",
			});
		},
	);

	it("shows the plugins' badges as the anonymous actor sees them, and they change the ETag", async () => {
		const linked = await published();
		const { slug } = await published();
		const before = await page(slug);
		expect(before.data.badges).toEqual([]);
		setActivePlugins([PLUGIN]);
		const seen: unknown[] = [];
		hookEngine.hooksFor(PLUGIN).collect("protocol.badges", (payload) => {
			seen.push(payload.actor);
			return [{ label: "Approved", tone: "success", protocolId: linked.id }];
		});
		const after = await page(slug);
		expect(seen).toEqual([{ kind: "anonymous" }]);
		expect(after.data.badges).toEqual([
			{
				label: "Approved",
				tone: "success",
				link: {
					href: `/p/ob/${linked.slug}`,
					text: "Open board, 2027-02-01 19:00",
				},
			},
		]);
		expect(after.headers.etag).not.toBe(before.headers.etag);
	});

	it("links no badge to a draft or to a protocol the anonymous reader may not read", async () => {
		const draft = await published();
		// raw-sql: the linked protocol was unpublished again.
		await database.sql`UPDATE protocol SET status = 'draft' WHERE id = ${draft.id}`;
		counter += 1;
		// raw-sql: a published protocol of a type anonymous readers may not read.
		const [closedType] = await database.sql`
			INSERT INTO meeting_type (name, short_name) VALUES ('Closed board', ${`cb${counter}`}) RETURNING id`;
		const [closed] = await database.sql`
			INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown,
				published_markdown_public, starts_at_local)
			VALUES (${`cb${counter}-2027-02-01`}, ${closedType!.id}, 'published', now(), now(), 'x', 'x',
				'2027-02-01 19:00:00') RETURNING id`;
		const { slug } = await published();
		setActivePlugins([PLUGIN]);
		hookEngine.hooksFor(PLUGIN).collect("protocol.badges", () => [
			{ label: "At a draft", tone: "success", protocolId: draft.id },
			{
				label: "At a closed protocol",
				tone: "success",
				protocolId: closed!.id as string,
			},
		]);
		expect((await page(slug)).data.badges).toEqual([
			{ label: "At a draft", tone: "success" },
			{ label: "At a closed protocol", tone: "success" },
		]);
	});

	it("lets the most specific level win and a plugin override both ways", async () => {
		const { slug } = await published({ indexing: "index" });
		await setType({ indexing: "noindex" });
		expect((await page(slug)).headers["x-robots-tag"]).toBe("index, follow");
		await db().update(protocol).set({ indexing: "inherit" });
		expect((await page(slug)).headers["x-robots-tag"]).toBe(
			"noindex, nofollow",
		);
		setActivePlugins([PLUGIN]);
		hookEngine.hooksFor(PLUGIN).resolve("seo.indexing", () => "index");
		expect((await page(slug)).headers["x-robots-tag"]).toBe("index, follow");
	});

	it("applies a plugin's valid head and ignores an invalid one", async () => {
		const { slug } = await published();
		setActivePlugins([PLUGIN]);
		const hooks = hookEngine.hooksFor(PLUGIN);
		hooks.wrap("seo.head", async (next) => {
			const head = (await next()) as {
				jsonLd: unknown[];
				description?: string;
			};
			head.jsonLd.push({ "@type": "Place", name: "Extra" });
			return head;
		});
		expect((await page(slug)).data.seo.jsonLd).toContain("Extra");
		hookEngine.removePlugin(PLUGIN);
		hookEngine
			.hooksFor(PLUGIN)
			.wrap("seo.head", async () => ({ canonical: "nope" }));
		const { data } = await page(slug);
		expect(data.seo.canonical).toContain("/p/ob/");
		expect(data.seo.jsonLd).not.toContain("nope");
	});

	it("sends the protocol's decision on its anonymous downloads, and noindex to signed-in readers", async () => {
		const { slug } = await published();
		await expect(downloadRobotsOf(slug, true)).resolves.toBe("index, follow");
		await expect(downloadRobotsOf(slug, false)).resolves.toBe(
			"noindex, nofollow",
		);
		await setType({ indexing: "noindex" });
		await expect(downloadRobotsOf(slug, true)).resolves.toBe(
			"noindex, nofollow",
		);
	});
});

describe("confidentiality", () => {
	it("keeps internal markers, internal headings and titles out of the head, the graph and the sitemap", async () => {
		counter += 1;
		const slug = `ob-2027-03-${String(counter).padStart(2, "0")}`;
		// raw-sql: a published protocol whose text uses every form of internal scope.
		const [row] = await database.sql`
			INSERT INTO protocol (slug, type_id, status, drafted_at, published_at, published_markdown,
				published_markdown_public, has_internal, starts_at_local)
			VALUES (${slug}, ${typeId}, 'published', now(), now(), ${SOURCE_FIXTURE},
				${redactInternal(SOURCE_FIXTURE)}, true, '2027-03-01 19:00:00') RETURNING id`;
		await database.sql`INSERT INTO agenda_item (protocol_id, position, title, anchor, start_offset)
			VALUES (${row!.id}, 0, 'Welcome', 'welcome', 0)`;
		await database.sql`INSERT INTO agenda_item (protocol_id, position, title, internal, internal_title, anchor, start_offset)
			VALUES (${row!.id}, 1, 'Internal part', true, 'Salary review MARKER-internal-heading-7f3a', 'internal-0', 10)`;
		const { data } = await page(slug);
		const everything =
			JSON.stringify(data) +
			(await (await get(protocolSitemapGET, { n: "1" })).text()) +
			(await (await get(sitemapGET)).text());
		for (const marker of [...ALL_INTERNAL_MARKERS, "Salary review"]) {
			expect(everything).not.toContain(marker);
		}
		expect(data.seo.description).toContain("Welcome");
		expect(PUBLIC_MARKER).toBeDefined();
	});
});

describe("robots.txt", () => {
	it("allows public pages and their files and names the sitemap", async () => {
		const text = await (await get(robotsGET)).text();
		expect(text).toContain("User-agent: *");
		expect(text).toContain("Allow: /p/\n");
		expect(text).toContain("Allow: /protocols/*/attachments/*");
		expect(text).toContain("Disallow: /\n");
		expect(text).toContain(`Sitemap: ${state.config.publicUrl}/sitemap.xml`);
	});

	it("lets a plugin add lines but not remove the core ones", async () => {
		setActivePlugins([PLUGIN]);
		hookEngine.hooksFor(PLUGIN).wrap("seo.robots-txt", async (next) => {
			const data = (await next()) as { groups: { allow: string[] }[] };
			data.groups[0]!.allow.push("/extra/");
			return data;
		});
		expect(await (await get(robotsGET)).text()).toContain("Allow: /extra/");
		hookEngine.removePlugin(PLUGIN);
		hookEngine.hooksFor(PLUGIN).wrap("seo.robots-txt", async () => ({
			groups: [{ userAgents: ["*"], allow: [], disallow: ["/"] }],
			sitemaps: [],
		}));
		const text = await (await get(robotsGET)).text();
		expect(text).toContain("Allow: /p/\n");
	});
});

describe("sitemap.xml", () => {
	it("lists indexable published protocols only and pages them", async () => {
		const yes = await published();
		const hidden = await published({ indexing: "noindex" });
		const index = await (await get(sitemapGET)).text();
		expect(index).toContain("/sitemaps/protocols-1.xml");
		const body = await (await get(protocolSitemapGET, { n: "1" })).text();
		expect(body).toContain(`/p/ob/${yes.slug}`);
		expect(body).not.toContain(hidden.slug);
		expect(body).toContain("<lastmod>");
		await expect(get(protocolSitemapGET, { n: "9" })).rejects.toMatchObject({
			status: 404,
		});
		await expect(get(protocolSitemapGET, { n: "x" })).rejects.toMatchObject({
			status: 404,
		});
	});

	it("answers a revalidation with 304 and is valid when nothing is published", async () => {
		const first = await get(sitemapGET);
		const etag = first.headers.get("etag")!;
		expect(first.headers.get("cache-control")).toBe("public, max-age=300");
		expect((await get(sitemapGET, {}, { "if-none-match": etag })).status).toBe(
			304,
		);
		await setType({ anonymousRead: false });
		const empty = await (await get(sitemapGET)).text();
		expect(empty).toContain("<sitemapindex");
		expect(empty).not.toContain("<loc>");
		await setType({ anonymousRead: true });
	});

	it("includes a plugin source under its prefix, drops other paths and noindex pages", async () => {
		setActivePlugins([PLUGIN]);
		registrations.registrar(PLUGIN).sitemap.register({
			id: "pages",
			count: async () => 1,
			list: async () => [
				{ path: "/p/x/fixture/seo/a" },
				{ path: "/p/x/fixture/seo/hidden" },
				{ path: "/p/x/other/plugin/b" },
				{ path: "/p/x/fixture/seo/../c" },
			],
		});
		hookEngine
			.hooksFor(PLUGIN)
			.resolve("seo.indexing", (p) =>
				p.page.kind === "plugin-page" && p.page.path.endsWith("hidden")
					? "noindex"
					: undefined,
			);
		expect(await (await get(sitemapGET)).text()).toContain(
			"/sitemaps/fixture/seo/pages-1.xml",
		);
		const body = await (
			await get(pluginSitemapGET, {
				ns: "fixture",
				name: "seo",
				file: "pages-1.xml",
			})
		).text();
		expect(body).toContain("/p/x/fixture/seo/a");
		expect(body).not.toContain("hidden");
		expect(body).not.toContain("other/plugin");
		expect(body).not.toContain("..");
		for (const file of ["nope-1.xml", "pages-0.xml", "pages.xml"]) {
			await expect(
				get(pluginSitemapGET, { ns: "fixture", name: "seo", file }),
			).rejects.toMatchObject({ status: 404 });
		}
		// A disabled plugin contributes nothing.
		setActivePlugins([]);
		expect(await (await get(sitemapGET)).text()).not.toContain("fixture/seo");
	});
});

describe("the site settings", () => {
	it("are stored with an audit entry and compare-and-set, and read through the cache", async () => {
		const { value, version } = await seoSettings();
		expect(value.siteName).toBe("Tingbok");
		const next = { ...value, siteName: "Club" };
		const saved = await transaction((tx) =>
			saveSettings(tx, {
				value: next,
				before: value,
				expectedVersion: version,
				actor: { kind: "system" },
			}),
		);
		expect(saved).toBe(true);
		// The bus invalidated the cache of this instance.
		await vi.waitFor(async () =>
			expect((await seoSettings()).value.siteName).toBe("Club"),
		);
		const stale = await transaction((tx) =>
			saveSettings(tx, {
				value,
				before: next,
				expectedVersion: version,
				actor: { kind: "system" },
			}),
		);
		expect(stale).toBe(false);
		const audit = await db().query.auditLog.findMany({
			where: { action: "core:seo.settings-changed" },
		});
		expect(audit).toHaveLength(1);
		expect(audit[0]!.metadata).toMatchObject({ after: { siteName: "Club" } });
	});
});

describe("edge cases", () => {
	it("leaves out a plugin source that fails and empties the file of one whose list fails", async () => {
		setActivePlugins([PLUGIN]);
		registrations.registrar(PLUGIN).sitemap.register({
			id: "broken",
			count: async () => {
				throw new Error("count");
			},
			list: async () => {
				throw new Error("list");
			},
		});
		const index = await (await get(sitemapGET)).text();
		expect(index).not.toContain("fixture/seo");
		const file = await (
			await get(pluginSitemapGET, {
				ns: "fixture",
				name: "seo",
				file: "broken-1.xml",
			})
		).text();
		expect(file).toContain("<urlset");
		expect(file).not.toContain("<loc>");
	});

	it("has no protocol file before the first", async () => {
		expect(await protocolSitemap(sitemapDeps(), 0)).toBeUndefined();
	});

	it("reports a missing protocol and an unchanged choice from the setting", async () => {
		const { id } = await published();
		const deps = { hooks: hookEngine.core, instanceNoindex: false };
		const actor = { kind: "system" } as const;
		const set = (protocolId: string, value: "index" | "inherit") =>
			transaction((tx) =>
				setProtocolIndexing(tx, deps, { protocolId, value, actor }),
			);
		expect(await set("00000000-0000-4000-8000-000000000999", "index")).toBe(
			"missing",
		);
		expect(await set(id, "inherit")).toBe("unchanged");
		expect(await set(id, "index")).toBe("changed");
	});

	it("shows the instance default from SEO_NOINDEX", () => {
		const original = state.config;
		try {
			expect(instanceIndexing()).toBe("index");
			state.config = { ...original, seoNoindex: true };
			expect(instanceIndexing()).toBe("noindex");
		} finally {
			state.config = original;
		}
	});
});
