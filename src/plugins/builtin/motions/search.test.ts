import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };
import {
	firstLine,
	loadMotionRows,
	MOTION_KIND,
	motionEntry,
	motionSource,
} from "./search.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_motions_", Object.keys(en)),
);

const plain = (markdown: string) => markdown;

function motionRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "M-1",
		typeId: "type-a",
		createdOn: "2026-01-05",
		status: null,
		effectiveCategory: null,
		proposers: [],
		tags: [],
		draft: false,
		body: "",
		...overrides,
	} as never;
}

const publicPlace = { access: "public", typeId: "type-a" };

describe("firstLine", () => {
	it("returns the trimmed first line of the text", () => {
		expect(firstLine("  Buy printer paper \nsecond line")).toBe(
			"Buy printer paper",
		);
	});

	it("returns an empty string for an empty text", () => {
		expect(firstLine("")).toBe("");
	});

	it("cuts a long first line to the title's length", () => {
		expect(firstLine("x".repeat(500))).toHaveLength(120);
	});
});

describe("motionEntry", () => {
	it("writes no entry when no place shows the motion publicly", () => {
		expect(
			motionEntry(
				motionRow(),
				[{ access: "internal", typeId: "type-a" }],
				undefined,
				plain,
			),
		).toBeUndefined();
	});

	it("dates the entry by the latest occurrence and names the motion's id and first line", () => {
		const entry = motionEntry(
			motionRow({ body: "Adopt the plan\nMore detail." }),
			[publicPlace],
			"2026-03-02T09:00:00+00",
			plain,
		);
		expect(entry).toMatchObject({
			sourceKey: motionSource("M-1"),
			kind: MOTION_KIND,
			access: "public",
			title: "M-1 Adopt the plan",
			body: "Adopt the plan\nMore detail.",
			url: "/x/builtin/motions/M-1",
			linkPermission: "builtin:motions.read",
			languageTypeId: "type-a",
			audience: { typeIds: ["type-a"] },
			facets: {
				status: "undecided",
				category: [],
				proposers: [],
				tags: [],
				draft: false,
			},
			badges: [],
		});
		expect(entry?.date.toString()).toBe("2026-03-02");
	});

	it("dates a motion without occurrences by its creation date and titles an empty motion by its id", () => {
		const entry = motionEntry(motionRow(), [publicPlace], undefined, plain);
		expect(entry?.date.toString()).toBe("2026-01-05");
		expect(entry?.title).toBe("M-1");
	});

	it("keeps the outcome, category and proposers of a decided motion", () => {
		const entry = motionEntry(
			motionRow({
				status: "accepted",
				effectiveCategory: "budget",
				proposers: ["anna"],
				tags: ["spring"],
			}),
			[publicPlace, { access: "public", typeId: "type-b" }],
			undefined,
			plain,
		);
		expect(entry?.facets).toEqual({
			status: "accepted",
			category: ["budget"],
			proposers: ["anna"],
			tags: ["spring"],
			draft: false,
		});
		expect(entry?.audience.typeIds).toEqual(["type-a", "type-b"]);
	});

	it("badges a draft motion", () => {
		const entry = motionEntry(
			motionRow({ draft: true }),
			[publicPlace],
			undefined,
			plain,
		);
		expect(entry?.badges).toEqual([
			expect.objectContaining({ icon: "square-pen" }),
		]);
		expect(entry?.facets.draft).toBe(true);
	});
});

describe("loadMotionRows", () => {
	it("returns empty maps without reading the database when no ids are given", async () => {
		const db = {
			select: () => {
				throw new Error("the database must not be read");
			},
		} as never;
		const rows = await loadMotionRows(db, []);
		expect(rows.motions.size).toBe(0);
		expect(rows.places.size).toBe(0);
		expect(rows.latest.size).toBe(0);
	});
});
