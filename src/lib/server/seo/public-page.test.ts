import { describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { DEFAULT_SEO_SETTINGS } from "#lib/seo/settings.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { publicPluginPageSeo, publicProtocolSeo } from "./public-page.ts";

vi.mock("../log.ts", () => ({ logger: { warn: vi.fn() } }));

useLocale("en");

const deps = (answer?: "index" | "noindex", noindex = false) => ({
	hooks: {
		run: vi.fn(async (point: string) =>
			point === "seo.indexing" ? answer : undefined,
		),
	} as never,
	instanceNoindex: noindex,
	origin: "https://t.example.org",
	locale: "en",
	settings: DEFAULT_SEO_SETTINGS,
	timeZone: "Europe/Berlin",
});

const page = (meta: object = {}) => ({
	slug: "bm-2026-12-07",
	type: "bm",
	typeName: "Board",
	date: "2026-12-07",
	meta: {
		id: "p1",
		typeId: "t1",
		protocolIndexing: "inherit" as const,
		typeIndexing: "inherit" as const,
		startsAtLocal: Temporal.PlainDateTime.from("2026-12-07T19:00:00"),
		endsAtLocal: null,
		dateOnly: false,
		publishedAt: Temporal.Instant.from("2026-12-08T10:00:00Z"),
		agendaTitles: ["Budget"],
		...meta,
	},
});

describe("a public protocol page's head", () => {
	it("is indexable by default and complete", async () => {
		const result = await publicProtocolSeo(deps(), page());
		expect(result.indexing).toEqual({ index: true, source: "instance" });
		expect(result.head.robots).toBe("index, follow");
		expect(result.head.canonical).toBe(
			"https://t.example.org/p/bm/bm-2026-12-07",
		);
		expect(result.head.title).toBe("Board, 2026-12-07 · Tingbok");
		expect(result.head.jsonLd).toContain('"Report"');
	});

	it("keeps the metadata when noindex and forces the directives", async () => {
		const result = await publicProtocolSeo(
			deps(),
			page({ protocolIndexing: "noindex" }),
		);
		expect(result.head.robots).toBe("noindex, nofollow");
		expect(result.head.jsonLd).toContain('"Report"');
		expect(result.head.description).toContain("Budget");
	});

	it("falls back to the publish time without a schedule", async () => {
		const result = await publicProtocolSeo(
			deps(),
			page({ startsAtLocal: null }),
		);
		expect(result.head.jsonLd).toContain("2026-12-08T11:00:00+01:00");
	});
});

describe("a plugin page's head", () => {
	const input = {
		pluginId: "builtin:todos",
		path: "/p/x/builtin/todos/hello",
		title: "Hello",
	};

	it("starts from the instance value", async () => {
		const result = await publicPluginPageSeo(deps(undefined, true), input);
		expect(result.indexing).toEqual({ index: false, source: "instance" });
		expect(result.head.title).toBe("Hello · Tingbok");
		expect(result.head.robots).toBe("noindex, nofollow");
	});

	it("can be overridden by a plugin and may have no title", async () => {
		const result = await publicPluginPageSeo(deps("index", true), {
			...input,
			title: undefined,
		});
		expect(result.indexing).toEqual({ index: true, source: "plugin" });
		expect(result.head.title).toBe("Tingbok");
	});
});
