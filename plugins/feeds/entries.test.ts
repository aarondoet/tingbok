import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it } from "vitest";
import {
	type FeedEntry,
	type FeedSources,
	loadEntries,
	SCAN_LIMIT,
	titleOf,
} from "./entries.ts";

describe("titleOf", () => {
	it("is the trimmed title of the front matter", () => {
		expect(titleOf("---\ntitle: ' Annual meeting '\n---\n\n## A\n")).toBe(
			"Annual meeting",
		);
		expect(titleOf("---\r\ntitle: Annual\r\n---")).toBe("Annual");
	});

	it.each([
		["no front matter", "## A\n\n---\ntitle: No\n---\n"],
		["no title", "---\ndate: 2026-01-01\n---\n"],
		["a blank title", '---\ntitle: "  "\n---\n'],
		["a title that is no text", "---\ntitle: [a]\n---\n"],
		["empty front matter", "---\n# nothing\n---\n"],
		["front matter that is not YAML", "---\ntitle: [a\n---\n"],
	])("is absent with %s", (_, text) => {
		expect(titleOf(text)).toBeUndefined();
	});
});

/** A site with one public type and endless published protocols; `over` replaces what a test is about. */
function site(over: {
	index?: (id: string) => boolean;
	readable?: (id: string) => boolean;
	typeId?: string;
}) {
	const calls = { finds: 0 };
	const sources = {
		config: { baseUrl: "https://t.example.org" },
		access: {
			canRead: async (_: unknown, id: string) => over.readable?.(id) ?? true,
		},
		seo: {
			indexing: async ({ protocolId }: { protocolId: string }) => ({
				index: over.index?.(protocolId) ?? true,
				source: "instance",
			}),
		},
		protocols: {
			find: async ({
				after = "0",
				limit,
			}: {
				after?: string;
				limit: number;
			}) => {
				calls.finds += 1;
				const start = Number(after);
				return {
					protocols: Array.from({ length: limit }, (_, index) => ({
						id: `p${start + index}`,
						slug: `bm-${start + index}`,
						typeId: over.typeId ?? "board",
						date: Temporal.PlainDate.from("2026-01-05"),
						publishedAt: Temporal.Instant.from("2026-01-06T10:00:00Z"),
					})),
					next: String(start + limit),
				};
			},
			// A protocol that is deleted while it is read has neither.
			readText: async (id: string) =>
				over.readable?.(id) === false ? undefined : "## A\n",
			readAgenda: async (id: string) =>
				over.readable?.(id) === false ? undefined : [],
		},
	} as unknown as FeedSources;
	return { sources, calls };
}

const types = [{ id: "board", name: "Board", shortName: "BM" }];
const show = async (entry: FeedEntry): Promise<FeedEntry | undefined> => entry;

describe("loadEntries", () => {
	it("reads page after page until the feed is full", async () => {
		const { sources, calls } = site({ index: (id) => /[05]$/.test(id) });
		const entries = await loadEntries(sources, { types, limit: 15, show });
		expect(entries).toHaveLength(15);
		expect(entries[14]!.id).toBe("p70");
		expect(calls.finds).toBe(2);
	});

	it("stops after a fixed number of protocols when most of them are hidden", async () => {
		const { sources, calls } = site({ index: () => false });
		expect(await loadEntries(sources, { types, limit: 5, show })).toEqual([]);
		expect(calls.finds).toBe(SCAN_LIMIT / 50);
	});

	it("takes the next protocol for an entry that is not shown", async () => {
		const { sources } = site({});
		const ids = await loadEntries(sources, {
			types,
			limit: 2,
			show: async ({ id }) => (id === "p0" ? undefined : id),
		});
		expect(ids).toEqual(["p1", "p2"]);
	});

	it("leaves out a protocol that is unpublished or deleted while it is read", async () => {
		const { sources } = site({ readable: (id) => id !== "p0" });
		const entries = await loadEntries(sources, { types, limit: 1, show });
		expect(entries.map((entry) => entry.id)).toEqual(["p1"]);
	});

	it("leaves out a protocol of a type that was not public when the types were read", async () => {
		const { sources } = site({ typeId: "new" });
		expect(await loadEntries(sources, { types, limit: 1, show })).toEqual([]);
	});
});
