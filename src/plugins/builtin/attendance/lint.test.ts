import type { RuleContext, SyntaxRoot } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { sameNameGuest, SAME_NAME_GUEST_RULE } from "./lint.ts";
import { attendeesOf } from "./list.ts";

const position = {
	start: { line: 1, column: 1, offset: 0 },
	end: { line: 5, column: 4, offset: 60 },
};

/** A tree whose leading node is a YAML front matter with the given text. */
function protocolWith(
	value: string,
	node: Record<string, unknown> = {},
): SyntaxRoot {
	return {
		type: "root",
		access: "public",
		children: [{ type: "yaml", access: "public", value, position, ...node }],
	};
}

/** A rule context with only the directory filled in; the rule reads nothing else. */
function contextWith(
	directory: { name: string; archived?: boolean }[],
): RuleContext {
	return { directory } as unknown as RuleContext;
}

describe("sameNameGuest", () => {
	it("hints a guest without an id whose name is a directory person, anchored to the front matter", () => {
		const found = sameNameGuest(
			protocolWith("attendees:\n  - guest: Anna Berg\n"),
			contextWith([{ name: "Anna Berg" }]),
		);
		expect(found).toEqual([
			{
				ruleId: SAME_NAME_GUEST_RULE,
				anchor: {
					startLine: 1,
					endLine: 5,
					offsets: { start: 0, end: 60 },
				},
				message: {
					key: "plugin_builtin_attendance_same_name_guest",
					inputs: { name: "Anna Berg" },
				},
			},
		]);
	});

	it("matches names without regard to case and surrounding space", () => {
		const found = sameNameGuest(
			protocolWith("attendees:\n  - guest: '  ANNA berg '\n"),
			contextWith([{ name: "anna BERG" }]),
		);
		expect(found.map((diagnostic) => diagnostic.message.inputs)).toEqual([
			{ name: "ANNA berg" },
		]);
	});

	it("hints each name once, however many guests carry it", () => {
		const found = sameNameGuest(
			protocolWith("attendees:\n  - guest: Anna\n  - guest: anna\n"),
			contextWith([{ name: "Anna" }]),
		);
		expect(found).toHaveLength(1);
	});

	it("leaves a guest with an id alone: its identity is already known", () => {
		const found = sameNameGuest(
			protocolWith("attendees:\n  - guest: Anna\n    id: P-0000001\n"),
			contextWith([{ name: "Anna" }]),
		);
		expect(found).toEqual([]);
	});

	it("does not hint a name that no directory person has", () => {
		const found = sameNameGuest(
			protocolWith("attendees:\n  - guest: Bo\n"),
			contextWith([{ name: "Anna" }]),
		);
		expect(found).toEqual([]);
	});

	it("does not count an archived person, who cannot be a new guest's match", () => {
		const found = sameNameGuest(
			protocolWith("attendees:\n  - guest: Anna\n"),
			contextWith([{ name: "Anna", archived: true }]),
		);
		expect(found).toEqual([]);
	});

	it("ignores entries that are not guests: handles, person entries, and malformed guests", () => {
		const found = sameNameGuest(
			protocolWith(
				"attendees:\n  - anna\n  - person: anna\n  - guest: 3\n  - null\n  - 7\n",
			),
			contextWith([{ name: "anna" }, { name: "3" }]),
		);
		expect(found).toEqual([]);
	});

	it("reports nothing without a leading front matter node", () => {
		expect(
			sameNameGuest(
				{
					type: "root",
					access: "public",
					children: [{ type: "paragraph", access: "public" }],
				},
				contextWith([{ name: "Anna" }]),
			),
		).toEqual([]);
		expect(
			sameNameGuest(
				{ type: "root", access: "public", children: [] },
				contextWith([]),
			),
		).toEqual([]);
	});

	it("reports nothing when the front matter has no offsets to anchor to", () => {
		const context = contextWith([{ name: "Anna" }]);
		const value = "attendees:\n  - guest: Anna\n";
		const withoutPosition = {
			type: "root",
			access: "public",
			children: [{ type: "yaml", access: "public", value }],
		} as SyntaxRoot;
		const withoutStart = protocolWith(value, {
			position: { start: { line: 1 }, end: { line: 3, offset: 20 } },
		});
		const withoutEnd = protocolWith(value, {
			position: { start: { line: 1, offset: 0 }, end: { line: 3 } },
		});
		expect(sameNameGuest(withoutPosition, context)).toEqual([]);
		expect(sameNameGuest(withoutStart, context)).toEqual([]);
		expect(sameNameGuest(withoutEnd, context)).toEqual([]);
	});
});

describe("attendeesOf", () => {
	it("reads the attendees list of the leading YAML node", () => {
		expect(attendeesOf(protocolWith("attendees:\n  - anna\n"))).toEqual([
			"anna",
		]);
	});

	it("reads nothing from a missing, malformed or non-list front matter", () => {
		expect(
			attendeesOf({ type: "root", access: "public", children: [] }),
		).toEqual([]);
		expect(attendeesOf(protocolWith("attendees: [", {}))).toEqual([]);
		expect(attendeesOf(protocolWith("attendees: anna"))).toEqual([]);
		expect(attendeesOf(protocolWith("- a\n- b"))).toEqual([]);
		expect(attendeesOf(protocolWith("attendees: anna", { value: 3 }))).toEqual(
			[],
		);
	});
});
