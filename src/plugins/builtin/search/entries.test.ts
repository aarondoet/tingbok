import type { I18nKey, Logger } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { describe, expect, it, vi } from "vitest";
import {
	checkFacets,
	checkSourceKey,
	entrySchema,
	FACETS_LIMIT,
	isI18nKey,
	kindSchema,
	limited,
	parseInput,
	payloadHash,
	rowOf,
	SearchInputError,
	TEXT_LIMIT,
	type EntryRow,
	type StoredFacet,
} from "./entries.ts";

const key = (name: string) =>
	Object.assign(() => name, { key: name }) as unknown as I18nKey;

const logger = () => {
	const warn = vi.fn();
	return { warn, logger: { warn } as unknown as Logger };
};

const declared: StoredFacet[] = [
	{
		key: "status",
		label: "facet_status",
		type: "enum",
		options: [
			{ value: "open", label: "status_open" },
			{ value: "done", label: "status_done" },
		],
	},
	{ key: "tags", label: "facet_tags", type: "tags" },
	{ key: "owner", label: "facet_owner", type: "handle" },
	{ key: "due", label: "facet_due", type: "date" },
	{ key: "urgent", label: "facet_urgent", type: "boolean" },
];

const baseRow: EntryRow = {
	sourceKey: "builtin:todos/todo:1",
	access: "public",
	kind: "builtin:todos/todo",
	pluginId: "builtin:todos",
	protocolId: null,
	audienceTypeIds: [],
	audienceAuthenticated: true,
	languageTypeId: null,
	language: "english",
	title: "Title",
	headings: "",
	body: "Body",
	url: "/todos/1",
	linkPermission: null,
	date: null,
	facets: {},
	badges: [],
	anonymous: false,
};

describe("isI18nKey", () => {
	it("accepts message references only", () => {
		expect(isI18nKey(key("a"))).toBe(true);
		expect(isI18nKey("a")).toBe(false);
		expect(isI18nKey(null)).toBe(false);
		expect(isI18nKey(() => "x")).toBe(false);
	});
});

describe("kindSchema and entrySchema", () => {
	it("accepts a kind with message labels", () => {
		const parsed = parseInput(
			kindSchema,
			{ id: "builtin:todos/todo", label: key("kind_todo"), icon: "check" },
			"kind",
		);
		expect(parsed.facets).toEqual([]);
	});

	it("refuses a kind id without a namespace", () => {
		expect(() =>
			parseInput(
				kindSchema,
				{ id: "todo", label: key("kind_todo"), icon: "check" },
				"kind",
			),
		).toThrow(SearchInputError);
	});

	it("refuses a facet key with capitals", () => {
		expect(() =>
			parseInput(
				kindSchema,
				{
					id: "builtin:todos/todo",
					label: key("kind_todo"),
					icon: "check",
					facets: [{ key: "Status", label: key("x"), type: "enum" }],
				},
				"kind",
			),
		).toThrow(/kind \(facets\.0\.key\) is not valid/);
	});

	it("accepts an entry with an audience of types and refuses a non-path url", () => {
		const entry = {
			sourceKey: "a:1",
			kind: "a/b",
			access: "internal",
			audience: { typeIds: ["meeting"] },
			title: "T",
			body: "B",
			url: "/x/1",
		};
		expect(parseInput(entrySchema, entry, "entry").access).toBe("internal");
		expect(() =>
			parseInput(entrySchema, { ...entry, url: "//evil.example" }, "entry"),
		).toThrow(SearchInputError);
		expect(() =>
			parseInput(entrySchema, { ...entry, url: "/a\\b" }, "entry"),
		).toThrow(SearchInputError);
	});

	it("accepts the authenticated audience and refuses other access levels", () => {
		const entry = {
			sourceKey: "a:1",
			kind: "a/b",
			access: "public",
			audience: { authenticated: true },
			title: "T",
			body: "B",
			url: "/x/1",
		};
		expect(parseInput(entrySchema, entry, "entry").audience).toEqual({
			authenticated: true,
		});
		expect(() =>
			parseInput(entrySchema, { ...entry, access: "editorial" }, "entry"),
		).toThrow(SearchInputError);
	});
});

describe("parseInput", () => {
	it("names the field of the first problem", () => {
		expect(() => parseInput(entrySchema, {}, "entry")).toThrow(
			SearchInputError,
		);
	});

	it("omits the field name when the whole value is wrong", () => {
		expect(() => parseInput(entrySchema, "nope", "entry")).toThrow(
			"entry is not valid",
		);
	});
});

describe("checkFacets", () => {
	it("keeps declared facets of every type", () => {
		const out = checkFacets(declared, {
			status: "open",
			tags: ["a", "b"],
			owner: "alice",
			due: Temporal.PlainDate.from("2026-12-24"),
			urgent: true,
		});
		expect(out).toEqual({
			status: "open",
			tags: ["a", "b"],
			owner: ["alice"],
			due: "2026-12-24",
			urgent: true,
		});
	});

	it("accepts a handle given as a list and no facets at all", () => {
		expect(checkFacets(declared, { owner: ["bob"] })).toEqual({
			owner: ["bob"],
		});
		expect(checkFacets(declared, undefined)).toEqual({});
	});

	it("refuses an undeclared facet", () => {
		expect(() => checkFacets(declared, { other: "x" })).toThrow(
			"facet other is not declared by its kind",
		);
	});

	it("refuses an enum value outside its options, and a non-text enum", () => {
		expect(() => checkFacets(declared, { status: "later" })).toThrow(
			"facet status must be one of its options",
		);
		expect(() => checkFacets(declared, { status: 3 })).toThrow(
			"must be one of its options",
		);
		expect(() =>
			checkFacets([{ key: "s", label: "l", type: "enum" }], { s: "x" }),
		).toThrow("must be one of its options");
	});

	it("refuses tags that are not a list of text", () => {
		expect(() => checkFacets(declared, { tags: [1] })).toThrow(
			"facet tags must be a list of text",
		);
		expect(() => checkFacets(declared, { tags: "a" })).toThrow(
			"facet tags must be a list of text",
		);
	});

	it("refuses a handle that is neither text nor a list", () => {
		expect(() => checkFacets(declared, { owner: 4 })).toThrow(
			"facet owner must be a list of text",
		);
	});

	it("refuses a date that is not a plain date", () => {
		expect(() => checkFacets(declared, { due: "2026-12-24" })).toThrow(
			"facet due must be a plain date",
		);
	});

	it("refuses a boolean that is not true or false", () => {
		expect(() => checkFacets(declared, { urgent: "yes" })).toThrow(
			"facet urgent must be true or false",
		);
	});

	it("refuses facets longer than the limit", () => {
		const long = "x".repeat(FACETS_LIMIT);
		expect(() =>
			checkFacets([{ key: "tags", label: "l", type: "tags" }], {
				tags: [long],
			}),
		).toThrow(`facets are longer than ${FACETS_LIMIT} characters`);
	});
});

describe("limited", () => {
	it("keeps a short text", () => {
		const { logger: log, warn } = logger();
		expect(limited("short", log, "body")).toBe("short");
		expect(warn).not.toHaveBeenCalled();
	});

	it("cuts a long text at a word and reports it", () => {
		const { logger: log, warn } = logger();
		const text = `${"a".repeat(TEXT_LIMIT - 5)} bbbbbbbbb`;
		const cut = limited(text, log, "body");
		expect(cut.length).toBeLessThanOrEqual(TEXT_LIMIT);
		expect(cut.endsWith("a")).toBe(true);
		expect(warn).toHaveBeenCalledWith(
			{ field: "body", length: text.length },
			"search text truncated",
		);
	});

	it("cuts at the limit when the long text has no space", () => {
		const { logger: log } = logger();
		const cut = limited("x".repeat(TEXT_LIMIT + 10), log, "title");
		expect(cut.length).toBe(TEXT_LIMIT);
	});
});

describe("payloadHash", () => {
	it("is stable for equal content and changes with the content", async () => {
		const first = await payloadHash(baseRow);
		expect(await payloadHash({ ...baseRow })).toBe(first);
		expect(await payloadHash({ ...baseRow, body: "Other" })).not.toBe(first);
		expect(first).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe("rowOf", () => {
	const { logger: log } = logger();
	const extra = {
		pluginId: "builtin:todos",
		protocolId: null,
		language: "german" as const,
		facets: { status: "open" },
		badges: [{ label: "Due", icon: "clock" }],
		anonymous: false,
	};

	it("maps a typed audience and a date into the row", () => {
		const row = rowOf(
			{
				sourceKey: "builtin:todos/todo:1",
				kind: "builtin:todos/todo",
				access: "internal",
				audience: { typeIds: ["meeting", "board"] },
				title: "Title",
				body: "Body",
				url: "/todos/1",
				date: Temporal.PlainDate.from("2026-01-02"),
				languageTypeId: "meeting",
			},
			extra,
			log,
		);
		expect(row.audienceTypeIds).toEqual(["meeting", "board"]);
		expect(row.audienceAuthenticated).toBe(false);
		expect(row.date).toBe("2026-01-02");
		expect(row.headings).toBe("");
		expect(row.languageTypeId).toBe("meeting");
		expect(row.language).toBe("german");
		expect(row.linkPermission).toBeNull();
	});

	it("maps the authenticated audience and keeps the link permission", () => {
		const row = rowOf(
			{
				sourceKey: "s:1",
				kind: "k/x",
				access: "public",
				audience: { authenticated: true },
				title: "T",
				headings: "H",
				body: "B",
				url: "/p",
				linkPermission: "builtin:people.manage",
			},
			extra,
			log,
		);
		expect(row.audienceTypeIds).toEqual([]);
		expect(row.audienceAuthenticated).toBe(true);
		expect(row.headings).toBe("H");
		expect(row.date).toBeNull();
		expect(row.linkPermission).toBe("builtin:people.manage");
		expect(row.languageTypeId).toBeNull();
	});
});

describe("checkSourceKey", () => {
	it("accepts a key that names its kind and an entity", () => {
		expect(() =>
			checkSourceKey("builtin:todos/todo", "builtin:todos/todo:7"),
		).not.toThrow();
	});

	it("refuses a key of another kind or without an entity", () => {
		expect(() =>
			checkSourceKey("builtin:todos/todo", "builtin:people/person:7"),
		).toThrow(SearchInputError);
		expect(() =>
			checkSourceKey("builtin:todos/todo", "builtin:todos/todo:"),
		).toThrow(SearchInputError);
	});
});
