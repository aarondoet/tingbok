import type { SeoHead } from "@tingbok/plugin-sdk";
import {
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestHostOptions,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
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
