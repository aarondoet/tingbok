import { describe, expect, it } from "vitest";
import {
	findTrailingBlock,
	formatAttributes,
	formatValue,
	isWritableValue,
	mentionsInternal,
	parseAttributeContent,
	parseAttributes,
} from "./attributes.ts";

/** The attributes of a group that parses; fails the test otherwise. */
function read(group: string) {
	const result = parseAttributes(group);
	if (!result.ok) {
		throw new Error(`expected ${group} to parse: ${result.reason}`);
	}
	return result.attributes;
}

describe("parseAttributes", () => {
	it("reads an ID, key-value pairs and flags", () => {
		expect(read("{#T-17 assignees=anna,ben due=2026-12-05 internal}")).toEqual({
			id: "T-17",
			values: { assignees: "anna,ben", due: "2026-12-05" },
			flags: ["internal"],
		});
	});

	it("reads quoted values with spaces and commas, and bare values with unicode letters", () => {
		expect(read('{waiting="vendor reply, urgent" name=Müller}')).toEqual({
			values: { waiting: "vendor reply, urgent", name: "Müller" },
			flags: [],
		});
	});

	it("reads an empty group and a group with only spaces", () => {
		expect(read("{}")).toEqual({ values: {}, flags: [] });
		expect(read("{ \t }")).toEqual({ values: {}, flags: [] });
	});

	it("accepts tabs and several spaces between tokens", () => {
		expect(read("{#a\tb=c   d}")).toEqual({
			id: "a",
			values: { b: "c" },
			flags: ["d"],
		});
	});

	it("rejects text that is not a closed group", () => {
		for (const text of ["", "{", "#a}", "a{#b}c", "{#a"]) {
			expect(parseAttributes(text).ok, text).toBe(false);
		}
		expect(parseAttributes("{#a\n}")).toEqual({
			ok: false,
			reason: "the group spans lines",
		});
	});

	it("reads a quoted value with punctuation, and rejects the markers it may not hold", () => {
		expect(
			parseAttributes('{title="Budget 2026. Really (yes)? It\'s!"}'),
		).toEqual({
			ok: true,
			attributes: {
				values: { title: "Budget 2026. Really (yes)? It's!" },
				flags: [],
			},
		});
		for (const group of [
			'{a="x@y"}',
			'{a="x*y"}',
			'{a="x_y"}',
			'{a="x&amp;"}',
		]) {
			expect(parseAttributes(group).ok).toBe(false);
		}
	});

	it("rejects every malformed content with a reason", () => {
		const cases: [string, string][] = [
			["{#a#b}", "an invalid ID"],
			["{a=b=c}", "tokens need a space between them"],
			["{#a #b}", "a second ID"],
			["{#bad!id}", "an invalid ID"],
			["{#.bad}", "an invalid ID"],
			["{a=b a=c}", "the key a twice"],
			["{x x}", "the flag x twice"],
			['{a="unclosed}', "tokens need a space between them"],
			['{a="bad \\n"}', "tokens need a space between them"],
			['{a="x\\q"}', "tokens need a space between them"],
			['{a="x\\"y"}', "tokens need a space between them"],
			["{#a*}", "an invalid ID"],
			["{a=x*}", "tokens need a space between them"],
			["{Upper}", "an unknown token"],
			["{a=}", "tokens need a space between them"],
			["{!}", "an unknown token"],
			["{a=b}}", "tokens need a space between them"],
		];
		for (const [group, reason] of cases) {
			expect(parseAttributes(group), group).toEqual({ ok: false, reason });
		}
	});

	it("reads the content alone with parseAttributeContent", () => {
		expect(parseAttributeContent("#a")).toEqual({
			ok: true,
			attributes: { id: "a", values: {}, flags: [] },
		});
		expect(parseAttributeContent("a=")).toEqual({
			ok: false,
			reason: "tokens need a space between them",
		});
	});
});

describe("findTrailingBlock", () => {
	it("finds the closed group at the end of a text", () => {
		expect(findTrailingBlock("Send minutes {#T-17 due=2026-12-05}")).toEqual({
			start: 13,
			group: "{#T-17 due=2026-12-05}",
			malformed: false,
			attributes: { id: "T-17", values: { due: "2026-12-05" }, flags: [] },
		});
	});

	it("reads a brace inside a value as a malformed group, since values hold no braces", () => {
		expect(findTrailingBlock('a {note="x {y} z"}')).toEqual({
			start: 11,
			group: '{y} z"}',
			malformed: true,
		});
	});

	it("skips an earlier brace that is not a group at the end", () => {
		expect(findTrailingBlock("Use {braces} {#T-1}")).toEqual({
			start: 13,
			group: "{#T-1}",
			malformed: false,
			attributes: { id: "T-1", values: {}, flags: [] },
		});
	});

	it("reports the last group that reaches the end as malformed", () => {
		expect(findTrailingBlock('text {a="unclosed}')).toEqual({
			start: 5,
			group: '{a="unclosed}',
			malformed: true,
		});
	});

	it("finds nothing when the text does not end with a closing brace", () => {
		expect(findTrailingBlock("no braces here")).toBeUndefined();
		expect(findTrailingBlock("{#T-1} and more")).toBeUndefined();
		expect(findTrailingBlock("stray { brace")).toBeUndefined();
	});

	it("reports an unclosed group that mentions internal as malformed, fail closed", () => {
		expect(findTrailingBlock("open {internal")).toEqual({
			start: 5,
			group: "{internal",
			malformed: true,
		});
	});
});

describe("mentionsInternal", () => {
	it("finds the bare word internal and not a word that contains it", () => {
		expect(mentionsInternal("{internal")).toBe(true);
		expect(mentionsInternal("{a=internal")).toBe(true);
		expect(mentionsInternal("{internals}")).toBe(false);
		expect(mentionsInternal("{x-internal}")).toBe(false);
		expect(mentionsInternal("{internal_x}")).toBe(false);
	});
});

describe("formatAttributes and formatValue", () => {
	it("writes the ID, the pairs and the flags in order, and nothing for empty attributes", () => {
		expect(
			formatAttributes({
				id: "T-17",
				values: { assignees: "anna,ben", waiting: "vendor reply" },
				flags: ["internal"],
			}),
		).toBe('{#T-17 assignees=anna,ben waiting="vendor reply" internal}');
		expect(formatAttributes({ values: {}, flags: [] })).toBe("");
	});

	it("quotes only the values that need it, and writes them as they are", () => {
		expect(formatValue("plain-value-12")).toBe("plain-value-12");
		expect(formatValue("two words")).toBe('"two words"');
		expect(formatValue("")).toBe('""');
		expect(isWritableValue("two words, a:b+c%d#e-f")).toBe(true);
		expect(isWritableValue("Budget 2026. Really (yes)? It's 'fine'!")).toBe(
			true,
		);
		expect(isWritableValue("a_b")).toBe(false);
		expect(isWritableValue("a@b.c")).toBe(false);
		expect(isWritableValue("a*b")).toBe(false);
		expect(isWritableValue('a"b')).toBe(false);
	});

	it("round-trips: formatting a parsed group gives the canonical group", () => {
		const cases = [
			"{#T-17 assignees=anna,ben due=2026-12-05}",
			'{#T-18 waiting="vendor reply" since=2026-11-20}',
			'{note="a b c" internal}',
			"{internal}",
		];
		for (const group of cases) {
			expect(formatAttributes(read(group))).toBe(group);
		}
	});
});

describe("rule IDs as bare values", () => {
	it("reads a rule ID with a slash bare, and a list of them", () => {
		expect(
			parseAttributeContent("lint-ignore=core/image-alt,core/unknown-id"),
		).toEqual({
			ok: true,
			attributes: {
				values: { "lint-ignore": "core/image-alt,core/unknown-id" },
				flags: [],
			},
		});
	});

	it("writes a value with a slash bare, as the canonical form", () => {
		expect(formatValue("core/image-alt")).toBe("core/image-alt");
		expect(formatAttributes(read('{lint-ignore="core/image-alt"}'))).toBe(
			"{lint-ignore=core/image-alt}",
		);
	});

	it("still needs quotes for a value with a space", () => {
		expect(formatValue("a b")).toBe('"a b"');
	});
});
