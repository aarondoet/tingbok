import { describe, expect, it } from "vitest";
import * as v from "valibot";
import {
	createSyntaxRegistry,
	type Registration,
} from "#lib/syntax/registry.ts";
import { insertAllowed, insertEntries, presetSource } from "./inserts.ts";

const insert = (label: string, order: number, defaultData?: unknown) => ({
	label: label as never,
	icon: "clock",
	order,
	defaultData,
});

const registrations: Registration[] = [
	{
		pluginId: "test:todos",
		contribution: {
			lang: "todo",
			bare: "markdown",
			body: "markdown",
			schema: v.object({ status: v.optional(v.string(), "open") }),
			insert: insert("todo_label", 2, { status: "open" }),
		},
	},
	{
		pluginId: "test:meetings",
		contribution: {
			lang: "meeting",
			bare: "markdown",
			body: "markdown",
			schema: v.object({}),
			insert: insert("meeting_label", 1),
		},
	},
	{
		pluginId: "test:motions",
		contribution: {
			lang: "motion",
			bare: "markdown",
			body: "markdown",
			schema: v.object({}),
			insert: insert("motion_label", 1),
		},
	},
	{
		pluginId: "test:motions",
		contribution: {
			lang: "vote",
			bare: "markdown",
			body: "markdown",
			schema: v.object({}),
			nesting: { inside: { allow: ["core/internal"] } },
			insert: insert("vote_label", 2),
		},
	},
	{
		pluginId: "test:hidden",
		contribution: {
			lang: "hidden",
			bare: "markdown",
			body: "markdown",
			schema: v.object({}),
		},
	},
];

const registry = createSyntaxRegistry(registrations);

describe("insertEntries", () => {
	it("lists core's presets first, then the plugins' block types in order", () => {
		const ids = insertEntries(registry).map((entry) => entry.id);
		expect(ids.slice(0, 8)).toEqual([
			"core:agenda-item",
			"core:subheading",
			"core:bullet-list",
			"core:ordered-list",
			"core:task-list",
			"core:quote",
			"core:table",
			"core:rule",
		]);
		expect(ids.slice(8)).toEqual([
			"test:meetings:meeting",
			"test:motions:motion",
			"test:motions:vote",
			"test:todos:todo",
		]);
	});

	it("leaves out a block type without insert metadata", () => {
		expect(
			insertEntries(registry).some((entry) => entry.lang === "hidden"),
		).toBe(false);
	});

	it("fills a plugin entry's source from its defaults", () => {
		const todo = insertEntries(registry).find((entry) => entry.lang === "todo");
		expect(todo?.source).toBe('```todo\n---\nstatus: "open"\n---\n```');
	});

	it("gives a plugin entry without defaults an empty body", () => {
		const meeting = insertEntries(registry).find(
			(entry) => entry.lang === "meeting",
		);
		expect(meeting?.source).toBe("```meeting\n```");
	});

	it("gives every core preset its Markdown", () => {
		expect(presetSource("agenda-item")).toBe("## ");
		expect(presetSource("rule")).toBe("---");
		expect(presetSource("table")).toContain("| --- | --- |");
	});
});

describe("insertAllowed", () => {
	const entry = (id: string) => {
		const found = insertEntries(registry).find((item) => item.id === id);
		if (found === undefined) {
			throw new Error(`no entry ${id}`);
		}
		return found;
	};

	it("allows every entry outside an internal part", () => {
		expect(insertAllowed(entry("test:meetings:meeting"), registry, false)).toBe(
			true,
		);
		expect(insertAllowed(entry("core:agenda-item"), registry, false)).toBe(
			true,
		);
	});

	it("refuses a meeting, a motion and a todo inside an internal part, with no declaration", () => {
		expect(insertAllowed(entry("test:meetings:meeting"), registry, true)).toBe(
			false,
		);
		expect(insertAllowed(entry("test:motions:motion"), registry, true)).toBe(
			false,
		);
		expect(insertAllowed(entry("test:todos:todo"), registry, true)).toBe(false);
	});

	it("allows a block type that declares it may sit inside an internal part", () => {
		expect(insertAllowed(entry("test:motions:vote"), registry, true)).toBe(
			true,
		);
	});

	it("allows core's presets inside an internal part, but not an agenda item", () => {
		expect(insertAllowed(entry("core:quote"), registry, true)).toBe(true);
		expect(insertAllowed(entry("core:subheading"), registry, true)).toBe(true);
		expect(insertAllowed(entry("core:agenda-item"), registry, true)).toBe(
			false,
		);
	});
});
