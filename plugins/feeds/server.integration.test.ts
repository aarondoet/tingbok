import {
	definePlugin,
	type PluginId,
	type SeoHead,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestHostOptions,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { afterEach, describe, expect, it } from "vitest";
import {
	ALL_INTERNAL_MARKERS,
	PUBLIC_MARKER,
	SOURCE_FIXTURE,
} from "../../tests/confidentiality/fixtures.ts";
import { readAtom, readRss } from "../../tests/helpers/feed-validity.ts";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import { publicTextOf } from "../../tests/helpers/public-text.ts";
import manifest from "./manifest.ts";
import server from "./server.ts";
import type { FeedsExports, PluginFeed, PluginFeedEntry } from "./types.ts";

const ID = "tingbok:feeds";
const BASE = "https://t.example.org";
const ROOT = `${BASE}/api/v1/plugins/tingbok/feeds`;
const BOARD = "0198c000-0000-7000-8000-00000000000a";
const CLUB = "0198c000-0000-7000-8000-00000000000b";
const CLOSED = "0198c000-0000-7000-8000-00000000000c";

const { env } = await useTestDatabase();
const plugin: TestPlugin = { manifest, server: server as never };
const TYPES = [
	{ id: BOARD, name: "Board & co", shortName: "BM", anonymousRead: true },
	{ id: CLUB, name: "Club", shortName: "CL", anonymousRead: true },
	{ id: CLOSED, name: "Closed", shortName: "CD" },
];

useLocale("en");

for (const check of conformanceChecks({
	plugins: [plugin],
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

let host: TestHost | undefined;
afterEach(async () => {
	await host?.close();
	host = undefined;
});

const start = async (
	protocols: TestProtocol[],
	options: Partial<TestHostOptions> = {},
) => {
	host = await createTestHost({
		plugins: [plugin],
		database: databaseFromEnv(env),
		baseUrl: BASE,
		siteName: "Council",
		types: TYPES,
		protocols,
		...options,
	});
	return host;
};

let count = 0;
/** A published protocol of the board; `over` changes what a test is about. */
function protocol(over: Partial<TestProtocol> = {}): TestProtocol {
	count += 1;
	const text = "## Welcome\n";
	return {
		id: `0198c000-0000-7000-8000-${String(count).padStart(12, "0")}`,
		slug: `bm-2026-03-02-${count}`,
		typeId: BOARD,
		date: "2026-03-02",
		publishedAt: "2026-03-05T08:00:00Z",
		publicText: text,
		internalText: text,
		agenda: [
			{ position: 0, anchor: "welcome", title: "Welcome", internal: false },
		],
		...over,
	};
}

/** Calls a route of the plugin as the host does for an anonymous request. */
async function get(
	path: string,
	params: Record<string, string> = {},
	headers: Record<string, string> = {},
): Promise<Response> {
	const { route } = host!
		.surfaces(ID)
		.routes.find((candidate) => candidate.path === path)!;
	expect(route.auth).toBe("public");
	return (await route.handler(undefined, {
		db: host!.db(ID),
		actor: { kind: "anonymous" },
		params,
		headers: new Headers(headers),
	} as never)) as Response;
}

const atom = async () => readAtom(await (await get("/atom.xml")).text());
const idsOf = async () => (await atom()).entries.map((entry) => entry.id);
const urn = ({ id }: TestProtocol) => `urn:uuid:${id}`;

describe("the feed of the site", () => {
	it("lists the public protocols by their last publish, the same in both formats", async () => {
		const older = protocol({
			publishedAt: "2026-03-04T08:00:00Z",
			publicText: "---\ntitle: Annual meeting\n---\n\n## Welcome\n",
		});
		const newer = protocol({
			typeId: CLUB,
			slug: "cl-2026-03-02",
			date: "2026-03-02T19:30",
			agenda: [],
		});
		await start([
			older,
			newer,
			protocol({ publishedAt: undefined }),
			protocol({ typeId: CLOSED }),
		]);
		const feed = await atom();
		expect(feed).toMatchObject({
			id: `${ROOT}/atom.xml`,
			title: "Council: published protocols",
			author: "Council",
			language: "en",
			self: `${ROOT}/atom.xml`,
			site: `${BASE}/`,
			updated: "2026-03-05T08:00:00Z",
		});
		expect(feed.entries).toEqual([
			{
				id: urn(newer),
				title: expect.stringMatching(/^Club, .*2026.*7:30/),
				url: `${BASE}/p/cl/cl-2026-03-02`,
				html: expect.stringMatching(/^<p>[^<]*2026[^<]*7:30[^<]*<\/p>$/),
				time: "2026-03-05T08:00:00Z",
			},
			{
				id: urn(older),
				title: "Annual meeting",
				url: `${BASE}/p/bm/${older.slug}`,
				html: expect.stringMatching(
					/^<p>[^<]*2026[^<]*<\/p><ol><li>Welcome<\/li><\/ol>$/,
				),
				time: "2026-03-04T08:00:00Z",
			},
		]);

		const response = await get("/rss.xml");
		expect(response.headers.get("content-type")).toBe(
			"application/rss+xml; charset=utf-8",
		);
		const rss = readRss(await response.text());
		expect(rss.self).toBe(`${ROOT}/rss.xml`);
		expect(rss.entries).toEqual(
			feed.entries.map((entry) => ({
				...entry,
				time: expect.stringMatching(/ Mar 2026 08:00:00 GMT$/),
			})),
		);
	});

	it("answers 304 as long as nothing changed", async () => {
		await start([protocol()]);
		const etag = (await get("/atom.xml")).headers.get("etag")!;
		const again = await get("/atom.xml", {}, { "if-none-match": etag });
		expect(again.status).toBe(304);
	});

	it("leaves out what search engines may not list", async () => {
		const shown = protocol();
		await start([shown, protocol({ indexing: "noindex" })]);
		expect(await idsOf()).toEqual([urn(shown)]);
	});

	it("follows the settings for the language and the number of entries", async () => {
		const protocols = [1, 2, 3].map((hour) =>
			protocol({ publishedAt: `2026-03-05T0${hour}:00:00Z` }),
		);
		await start(protocols, {
			settings: { [ID]: { language: "de", entries: 2 } },
		});
		const feed = await atom();
		expect(feed).toMatchObject({
			title: "Council: veröffentlichte Protokolle",
			language: "de",
		});
		expect(feed.entries.map((entry) => entry.id)).toEqual([
			urn(protocols[2]!),
			urn(protocols[1]!),
		]);
	});
});

describe("the feed of a meeting type", () => {
	const typeFeed = (type: string) => get("/types/:type/atom.xml", { type });

	it("lists the protocols of the type, whatever the case of its short name", async () => {
		const board = protocol();
		await start([board, protocol({ typeId: CLUB })]);
		for (const name of ["bm", "BM"]) {
			const feed = readAtom(await (await typeFeed(name)).text());
			expect(feed).toMatchObject({
				id: `urn:uuid:${BOARD}`,
				title: "Council: published protocols, Board & co",
				self: `${ROOT}/types/bm/atom.xml`,
			});
			expect(feed.entries.map((entry) => entry.id)).toEqual([urn(board)]);
		}
		const rss = readRss(
			await (await get("/types/:type/rss.xml", { type: "bm" })).text(),
		);
		expect(rss.entries).toHaveLength(1);
	});

	it("is valid and empty for a public type that has nothing to list", async () => {
		await start([protocol({ indexing: "noindex" })]);
		const feed = readAtom(await (await typeFeed("bm")).text());
		expect(feed.entries).toEqual([]);
	});

	it("does not tell a type that is not public from one that does not exist", async () => {
		await start([protocol({ typeId: CLOSED })]);
		const [closed, unknown] = [await typeFeed("cd"), await typeFeed("zz")];
		expect([closed.status, unknown.status]).toEqual([404, 404]);
		expect(await closed.text()).toBe(await unknown.text());
	});
});

describe("a change", () => {
	const emit = async (
		event:
			| "protocol.publish"
			| "protocol.unpublish"
			| "protocol.delete"
			| "type.save"
			| "seo.indexing-changed",
		payload: object,
	) => {
		await host!.hooks.core.run(event, payload as never, {
			tx: host!.db(ID) as never,
		});
		await host!.deliverEvents();
	};

	it("shows once its event is delivered: the entry keeps its ID and moves up", async () => {
		const first = protocol({ publishedAt: "2026-03-01T08:00:00Z" });
		const second = protocol({ publishedAt: "2026-03-02T08:00:00Z" });
		await start([first, second]);
		expect(await idsOf()).toEqual([urn(second), urn(first)]);

		const ref = { protocolId: first.id, typeId: BOARD };
		first.publishedAt = undefined;
		// Until then the cached entries are served.
		expect(await idsOf()).toEqual([urn(second), urn(first)]);
		await emit("protocol.unpublish", ref);
		expect(await idsOf()).toEqual([urn(second)]);

		first.publishedAt = "2026-03-03T08:00:00Z";
		await emit("protocol.publish", ref);
		expect(await idsOf()).toEqual([urn(first), urn(second)]);
	});

	it.each([
		["protocol.delete", { protocolId: "x", typeId: BOARD }],
		["type.save", { typeId: BOARD }],
		["seo.indexing-changed", { scope: "type", id: BOARD }],
	] as const)("of %s makes the feeds be read again", async (event, payload) => {
		const shown = protocol();
		await start([shown]);
		expect(await idsOf()).toHaveLength(1);
		shown.indexing = "noindex";
		expect(await idsOf()).toHaveLength(1);
		await emit(event, payload);
		expect(await idsOf()).toEqual([]);
	});
});

describe("the links in a page's head", () => {
	const linksOf = async (page: object, head: Partial<SeoHead> = {}) => {
		const extended = (await host!.hooks.run(
			"seo.head",
			{ page, locale: "de" },
			{ inner: async () => ({ title: "Page", ...head }) } as never,
		)) as unknown as SeoHead;
		expect(extended.title).toBe("Page");
		return extended.links;
	};
	const pair = (folder: string, title: string) =>
		[
			["application/atom+xml", "atom.xml", "Atom"],
			["application/rss+xml", "rss.xml", "RSS"],
		].map(([type, file, format]) => ({
			rel: "alternate",
			type,
			href: `${ROOT}${folder}/${file}`,
			title: `${title} (${format})`,
		}));
	const SITE = pair("", "Council: veröffentlichte Protokolle");

	it("name the site's feed, and on a protocol also the type's, in the language of the page", async () => {
		await start([]);
		expect(await linksOf({ kind: "app-page", page: "start" })).toEqual(SITE);
		const page = { kind: "protocol", protocolId: "p", typeId: BOARD };
		expect(await linksOf(page)).toEqual([
			...SITE,
			...pair("/types/bm", "Council: veröffentlichte Protokolle, Board & co"),
		]);
		// A type that stopped being public a moment ago.
		expect(await linksOf({ ...page, typeId: CLOSED })).toEqual(SITE);
	});

	it("come after the links that are there already", async () => {
		await start([]);
		const other = {
			rel: "alternate",
			type: "text/calendar",
			href: `${BASE}/calendar.ics`,
		} as const;
		expect(
			await linksOf({ kind: "app-page", page: "sign-in" }, { links: [other] }),
		).toEqual([other, ...SITE]);
	});

	it("stay within the length a head allows", async () => {
		await start([], {
			types: [{ ...TYPES[0]!, name: "Board ".repeat(50) }],
		});
		const links = await linksOf({
			kind: "protocol",
			protocolId: "p",
			typeId: BOARD,
		});
		expect(links![2]!.title).toHaveLength(200);
	});
});

describe("other plugins", () => {
	const POLLS = "acme:polls" as PluginId;
	const FOLDER = `${ROOT}/from/acme/polls/open`;
	/** A plugin that uses the feeds in its setup. */
	const other = (
		setup: (feeds: FeedsExports, ctx: ServerContext) => void,
	): TestPlugin => ({
		manifest: definePlugin({
			id: POLLS,
			version: "1.0.0",
			apiVersion: ">=0.0.0",
			title: manifest.title,
			description: manifest.description,
			dependencies: { optional: { [ID]: "*" } },
		}),
		server: {
			actions: {},
			setup: (ctx: ServerContext) =>
				ctx.plugins.extend(ID, (feeds) => setup(feeds, ctx)),
		} as never,
	});
	const startWith = (
		setup: Parameters<typeof other>[0],
		protocols: TestProtocol[] = [],
		options: Partial<TestHostOptions> = {},
	) => start(protocols, { plugins: [plugin, other(setup)], ...options });
	const entry = (
		id: string,
		over: Partial<PluginFeedEntry> = {},
	): PluginFeedEntry => ({
		id,
		title: `Poll ${id}`,
		url: `${BASE}/p/x/acme/polls/${id}`,
		publishedAt: Temporal.Instant.from("2026-03-05T08:00:00Z"),
		...over,
	});
	const feed = (over: Partial<PluginFeed> = {}): PluginFeed => ({
		id: "open",
		title: (locale) => (locale === "de" ? "Offene Umfragen" : "Open polls"),
		description: () => "Polls to take part in",
		load: async () => [entry("1")],
		...over,
	});
	const pollFeed = (file = "atom.xml", name = "open") =>
		get(`/from/:scope/:plugin/:feed/${file}`, {
			scope: "acme",
			plugin: "polls",
			feed: name,
		});
	const polls = async () => readAtom(await (await pollFeed()).text());

	it("offer a feed of their own in both formats, the newest entry first", async () => {
		const asked: unknown[] = [];
		await startWith((feeds) => {
			feeds.registerFeed(
				feed({
					load: async (options) => {
						asked.push(options);
						return [
							entry("old", {
								publishedAt: Temporal.Instant.from("2026-03-01T08:00:00Z"),
							}),
							entry("a b", { summary: "Until Friday", items: ["Yes", "No"] }),
							// The same entry once more, from before it changed.
							entry("a b", {
								title: "Before",
								publishedAt: Temporal.Instant.from("2026-03-02T08:00:00Z"),
							}),
						];
					},
				}),
			);
			expect(feeds.addressOf("open")).toEqual({
				atom: `${FOLDER}/atom.xml`,
				rss: `${FOLDER}/rss.xml`,
			});
		});
		const found = await polls();
		expect(found).toMatchObject({
			id: `${FOLDER}/atom.xml`,
			title: "Open polls",
			author: "Council",
			self: `${FOLDER}/atom.xml`,
			updated: "2026-03-05T08:00:00Z",
		});
		expect(found.entries).toEqual([
			{
				id: `${FOLDER}#a%20b`,
				title: "Poll a b",
				url: `${BASE}/p/x/acme/polls/a b`,
				html: "<p>Until Friday</p><ol><li>Yes</li><li>No</li></ol>",
				time: "2026-03-05T08:00:00Z",
			},
			expect.objectContaining({ title: "Poll old" }),
		]);
		const rss = await pollFeed("rss.xml");
		expect(rss.headers.get("content-type")).toMatch(/^application\/rss\+xml/);
		const { entries } = readRss(await rss.text());
		expect(entries.map(({ id }) => id)).toEqual(
			found.entries.map(({ id }) => id),
		);
		// Both formats are written from the same entries.
		expect(asked).toEqual([{ limit: 50, locale: "en" }]);
	});

	it("get the language and the number of entries of the settings", async () => {
		await startWith(
			(feeds) =>
				feeds.registerFeed(
					feed({ load: async () => ["1", "2", "3"].map((id) => entry(id)) }),
				),
			[],
			{ settings: { [ID]: { language: "de", entries: 2 } } },
		);
		const found = await polls();
		expect(found).toMatchObject({ title: "Offene Umfragen", language: "de" });
		expect(found.entries).toHaveLength(2);
	});

	it("load their entries with the rights of a visitor", async () => {
		const internal = protocol({ typeId: CLOSED });
		const open = protocol();
		await startWith(
			(feeds, ctx) =>
				feeds.registerFeed(
					feed({
						load: async () => {
							const readable = [];
							for (const { id } of [internal, open]) {
								if (await ctx.access.canRead(id)) readable.push(entry(id));
							}
							return readable;
						},
					}),
				),
			[internal, open],
		);
		expect((await polls()).entries.map(({ title }) => title)).toEqual([
			`Poll ${open.id}`,
		]);
	});

	it("have no feed at an unknown address", async () => {
		await startWith((feeds) => feeds.registerFeed(feed()));
		expect((await pollFeed("atom.xml", "closed")).status).toBe(404);
	});

	it("make the feeds be read again", async () => {
		const entries = [entry("1")];
		let exported: FeedsExports | undefined;
		await startWith((feeds) => {
			exported = feeds;
			feeds.registerFeed(feed({ load: async () => [...entries] }));
		});
		expect((await polls()).entries).toHaveLength(1);
		entries.push(entry("2"));
		expect((await polls()).entries).toHaveLength(1);
		await exported!.refresh();
		expect((await polls()).entries).toHaveLength(2);
	});

	it("change an entry or leave it out, and another one takes its place", async () => {
		const [first, second, third] = [1, 2, 3].map((day) =>
			protocol({ publishedAt: `2026-03-0${day}T08:00:00Z` }),
		) as [TestProtocol, TestProtocol, TestProtocol];
		const seen: unknown[] = [];
		await startWith(
			(_, ctx) =>
				ctx.hooks.wrap("tingbok:feeds/entry", async (next, payload) => {
					seen.push(payload);
					const { source } = payload;
					const own = await next();
					if (source.kind !== "protocol" || own === undefined) return own;
					if (source.protocolId === third.id) return undefined;
					return { ...own, title: `${own.title}!`, summary: "Changed" };
				}),
			[first, second, third],
			{ settings: { [ID]: { language: "en", entries: 2 } } },
		);
		const { entries } = await atom();
		expect(entries.map(({ id }) => id)).toEqual([urn(second), urn(first)]);
		expect(entries[0]).toMatchObject({
			title: expect.stringMatching(/^Board & co, .*!$/),
			html: "<p>Changed</p><ol><li>Welcome</li></ol>",
			time: "2026-03-02T08:00:00Z",
		});
		expect(seen[0]).toEqual({
			source: { kind: "protocol", protocolId: third.id, typeId: BOARD },
			locale: "en",
		});
	});

	it("have a say in the feeds of plugins as well", async () => {
		await startWith((feeds, ctx) => {
			feeds.registerFeed(
				feed({ load: async () => [entry("1"), entry("2"), entry("2")] }),
			);
			ctx.hooks.wrap("tingbok:feeds/entry", async (next, { source }) =>
				source.kind === "plugin" &&
				source.plugin === POLLS &&
				source.feed === "open" &&
				source.id === "2"
					? undefined
					: next(),
			);
		});
		expect((await polls()).entries.map(({ title }) => title)).toEqual([
			"Poll 1",
		]);
	});

	it.each([
		["crashes", () => Promise.reject(new Error("broken"))],
		["gives no title", async () => ({ title: " ", url: BASE })],
		[
			"gives an address that is no page",
			async () => ({ title: "x", url: "javascript:alert(1)" }),
		],
	])("leave out an entry whose handler %s", async (_, handler) => {
		await startWith(
			(_feeds, ctx) => ctx.hooks.wrap("tingbok:feeds/entry", handler),
			[protocol()],
		);
		expect((await atom()).entries).toEqual([]);
		expect(JSON.stringify(host!.logs)).toContain(
			"An entry was left out of a feed",
		);
	});

	it("are named in the head of the pages they choose, up to the number a head may have", async () => {
		const linksOn = async (page: object, links: SeoHead["links"] = []) => {
			const head = (await host!.hooks.run("seo.head", { page, locale: "de" }, {
				inner: async () => ({ title: "Page", links }),
			} as never)) as unknown as SeoHead;
			return head.links!.map(({ href, title }) => [href, title]);
		};
		await startWith((feeds) => {
			feeds.registerFeed(
				feed({ isLinkedOn: (page) => page.kind === "app-page" }),
			);
			feeds.registerFeed(feed({ id: "all" }));
		});
		const start = { kind: "app-page", page: "start" };
		expect((await linksOn(start)).slice(2)).toEqual([
			[`${ROOT}/from/acme/polls/all/atom.xml`, "Offene Umfragen (Atom)"],
			[`${ROOT}/from/acme/polls/all/rss.xml`, "Offene Umfragen (RSS)"],
			[`${FOLDER}/atom.xml`, "Offene Umfragen (Atom)"],
			[`${FOLDER}/rss.xml`, "Offene Umfragen (RSS)"],
		]);
		const page = { kind: "protocol", protocolId: "p", typeId: CLOSED };
		expect(await linksOn(page)).toHaveLength(4);
		const others = Array.from({ length: 18 }, (_, index) => ({
			rel: "alternate" as const,
			type: "text/calendar",
			href: `${BASE}/${index}.ics`,
		}));
		expect(await linksOn(start, others)).toHaveLength(20);
	});
});

describe("confidentiality", () => {
	it("never carries internal text, an internal title or the text of the protocol", async () => {
		await start([
			protocol({
				publicText: publicTextOf(SOURCE_FIXTURE),
				internalText: `---\ntitle: ${ALL_INTERNAL_MARKERS[0]}\n---\n\n${SOURCE_FIXTURE}`,
				agenda: [
					{
						position: 0,
						anchor: "personnel",
						title: "Personnel matter",
						internal: true,
					},
				],
			}),
		]);
		for (const response of [
			await get("/atom.xml"),
			await get("/rss.xml"),
			await get("/types/:type/atom.xml", { type: "bm" }),
			await get("/types/:type/rss.xml", { type: "bm" }),
		]) {
			const text = await response.text();
			expect(text).toContain("Personnel matter");
			for (const marker of [
				...ALL_INTERNAL_MARKERS,
				PUBLIC_MARKER,
				"Salary review",
			]) {
				expect(text).not.toContain(marker);
			}
		}
	});
});
