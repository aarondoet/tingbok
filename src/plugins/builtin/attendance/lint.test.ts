import type { RuleContext, SyntaxRoot } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import {
	ARCHIVED_PERSON_MESSAGE,
	ARCHIVED_PERSON_RULE,
	archivedPerson,
	PROXY_LIMIT_RULE,
	PROXY_PRESENT_RULE,
	PROXY_TWICE_RULE,
	proxyLimit,
	proxyPresent,
	proxyTwice,
	sameNameGuest,
	SAME_NAME_GUEST_RULE,
} from "./lint.ts";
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

describe("archivedPerson", () => {
	it("hints a handle or person entry whose person is archived, anchored to the front matter", () => {
		const found = archivedPerson(
			protocolWith('attendees:\n  - anna\n  - { person: bo, from: "18:00" }\n'),
			contextWith([
				{ name: "anna", archived: true },
				{ name: "bo", archived: true },
			]),
		);
		expect(found).toEqual([
			{
				ruleId: ARCHIVED_PERSON_RULE,
				anchor: { startLine: 1, endLine: 5, offsets: { start: 0, end: 60 } },
				message: { key: ARCHIVED_PERSON_MESSAGE, inputs: { name: "anna" } },
			},
			{
				ruleId: ARCHIVED_PERSON_RULE,
				anchor: { startLine: 1, endLine: 5, offsets: { start: 0, end: 60 } },
				message: { key: ARCHIVED_PERSON_MESSAGE, inputs: { name: "bo" } },
			},
		]);
	});

	it("matches handles without regard to case, and hints each handle once", () => {
		const found = archivedPerson(
			protocolWith("attendees:\n  - ANNA\n  - anna\n"),
			contextWith([{ name: "Anna", archived: true }]),
		);
		expect(found.map((diagnostic) => diagnostic.message.inputs)).toEqual([
			{ name: "anna" },
		]);
	});

	it("leaves active people, guests, ids and unknown handles alone", () => {
		const found = archivedPerson(
			protocolWith(
				"attendees:\n  - anna\n  - { guest: Anna, id: P-0000001 }\n  - { guest: Anna }\n  - { person: P-0000001 }\n  - bo\n  - 3\n",
			),
			contextWith([{ name: "anna" }, { name: "Anna-old", archived: true }]),
		);
		expect(found).toEqual([]);
	});

	it("reports nothing without a front matter node or its offsets", () => {
		const context = contextWith([{ name: "anna", archived: true }]);
		expect(
			archivedPerson(
				{
					type: "root",
					access: "public",
					children: [{ type: "paragraph", access: "public" }],
				},
				context,
			),
		).toEqual([]);
		expect(
			archivedPerson(
				protocolWith("attendees:\n  - anna\n", {
					position: { start: { line: 1 }, end: { line: 3, offset: 20 } },
				}),
				context,
			),
		).toEqual([]);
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

describe("the proxy rules", () => {
	const anchor = { startLine: 1, endLine: 5, offsets: { start: 0, end: 60 } };
	const withMax = (maxProxies: unknown) =>
		({ settings: { meetingType: { maxProxies } } }) as unknown as RuleContext;
	const list = [
		"attendees:",
		"  - anna",
		"  - person: ben",
		"    proxyFor: [carl, Dora, dora, anna]",
		"  - guest: Erik",
		"    id: P-9",
		"    proxyFor: [carl, 7]",
		"  - guest: Fay",
		"    proxyFor: [gus]",
		"  - 42",
		// No name to report the entry by.
		"  - proxyFor: [hal, ida]",
	].join("\n");

	it("errs on an entry that holds more proxies than the meeting type allows, each name once", () => {
		expect(proxyLimit(protocolWith(list), withMax(2))).toEqual([
			{
				ruleId: PROXY_LIMIT_RULE,
				anchor,
				message: {
					key: "plugin_builtin_attendance_proxy_limit",
					inputs: { name: "ben", count: 3, max: 2 },
				},
			},
		]);
		expect(proxyLimit(protocolWith(list), withMax(0))).toHaveLength(3);
		expect(proxyLimit(protocolWith(list), withMax(3))).toEqual([]);
	});

	it("sets no limit without the setting, a number or front matter offsets", () => {
		expect(proxyLimit(protocolWith(list), withMax(undefined))).toEqual([]);
		expect(proxyLimit(protocolWith(list), withMax("2"))).toEqual([]);
		expect(
			proxyLimit(protocolWith(list), { settings: undefined } as never),
		).toEqual([]);
		expect(
			proxyLimit(protocolWith(list, { position: undefined }), withMax(0)),
		).toEqual([]);
	});

	it("warns once per person represented twice", () => {
		expect(proxyTwice(protocolWith(list))).toEqual([
			{
				ruleId: PROXY_TWICE_RULE,
				anchor,
				message: {
					key: "plugin_builtin_attendance_proxy_twice",
					inputs: { name: "dora" },
				},
			},
			{
				ruleId: PROXY_TWICE_RULE,
				anchor,
				message: {
					key: "plugin_builtin_attendance_proxy_twice",
					inputs: { name: "carl" },
				},
			},
		]);
	});

	it("warns about a represented person who is listed as present, by handle, id or guest name", () => {
		const present = [
			"attendees:",
			"  - anna",
			"  - guest: Fay",
			"  - person: ben",
			"    proxyFor: [ANNA, p-9, fay, nobody]",
			"  - guest: Erik",
			"    id: P-9",
		].join("\n");
		expect(proxyPresent(protocolWith(present))).toEqual(
			["ANNA", "p-9", "fay"].map((name) => ({
				ruleId: PROXY_PRESENT_RULE,
				anchor,
				message: {
					key: "plugin_builtin_attendance_proxy_present",
					inputs: { name },
				},
			})),
		);
		expect(
			proxyPresent(protocolWith(present, { position: undefined })),
		).toEqual([]);
		expect(proxyTwice(protocolWith("attendees: [anna]"))).toEqual([]);
	});
});
