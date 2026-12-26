import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { parse } from "#lib/syntax/parse.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { indexableTree, projectTree, scheduleOf } from "./project.ts";

const tree = (text: string) => parse(text);

describe("scheduleOf", () => {
	it("reads a date as a day without a time", () => {
		const schedule = scheduleOf(tree("---\ndate: 2026-12-24\n---\n"));
		expect(schedule.dateOnly).toBe(true);
		expect(schedule.startsAtLocal?.toString()).toBe("2026-12-24T00:00:00");
		expect(schedule.endsAtLocal).toBeNull();
	});

	it("reads a date with a time and an end time on the same day", () => {
		const schedule = scheduleOf(
			tree("---\ndate: 2026-12-24 18:30\nend: 20:00\n---\n"),
		);
		expect(schedule.dateOnly).toBe(false);
		expect(schedule.startsAtLocal?.toString()).toBe("2026-12-24T18:30:00");
		expect(schedule.endsAtLocal?.toString()).toBe("2026-12-24T20:00:00");
	});

	it("reads an end that is a date or a date with a time", () => {
		expect(
			scheduleOf(
				tree("---\ndate: 2026-12-24\nend: 2026-12-25\n---\n"),
			).endsAtLocal?.toString(),
		).toBe("2026-12-25T00:00:00");
		expect(
			scheduleOf(
				tree("---\ndate: 2026-12-24 23:00\nend: 2026-12-25 01:00\n---\n"),
			).endsAtLocal?.toString(),
		).toBe("2026-12-25T01:00:00");
	});

	it.each([
		["no front matter", "# Text\n"],
		["a date that is not a string", "---\ndate: 5\n---\n"],
		["a date with another shape", "---\ndate: tomorrow\n---\n"],
		["a day that does not exist", "---\ndate: 2026-02-31\n---\n"],
		["a front matter that is a list", "---\n- a\n---\n"],
		["a front matter that is not YAML", "---\n: : [\n---\n"],
	])("has no schedule for %s", (_name, text) => {
		expect(scheduleOf(tree(text))).toEqual({
			startsAtLocal: null,
			endsAtLocal: null,
			dateOnly: false,
		});
	});

	it("ignores an end that is not a real time", () => {
		for (const end of [
			"2026-02-31",
			"2026-02-31 10:00",
			"25:99",
			"later",
			"7",
		]) {
			expect(
				scheduleOf(tree(`---\ndate: 2026-12-24 10:00\nend: ${end}\n---\n`))
					.endsAtLocal,
			).toBeNull();
		}
	});
});

describe("projectTree", () => {
	it("tells whether the text has an internal part", () => {
		expect(projectTree(tree("## A\n")).hasInternal).toBe(false);
		expect(projectTree(tree("## A {internal}\n")).hasInternal).toBe(true);
	});
});

describe("indexableTree", () => {
	it("drops the nodes the nesting rules forbid and what they contain", () => {
		const registry = createSyntaxRegistry([
			{
				pluginId: "t:note",
				contribution: {
					lang: "note",
					bare: "markdown",
					body: "markdown",
					schema: v.looseObject({}),
				},
			},
		]);
		const parsed = parse(
			"## A\n\n```note\n- [ ] inner\n```\n\n- [ ] outer\n",
			registry.parseOptions,
		);
		const visible = indexableTree(parsed, registry);
		expect(visible.type).toBe("root");
		expect(visible.children.length).toBe(parsed.children.length);
	});
});
