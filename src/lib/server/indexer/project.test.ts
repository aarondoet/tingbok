import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { parse } from "#lib/syntax/parse.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	agendaOf,
	indexableTree,
	projectTree,
	scheduleOf,
	slugOf,
} from "./project.ts";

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

describe("slugOf", () => {
	it("keeps letters and digits of any script and joins the rest with hyphens", () => {
		expect(slugOf("Budget & Finanzen 2027")).toBe("budget-finanzen-2027");
		expect(slugOf("Überblick")).toBe("überblick");
	});

	it("never answers an empty anchor", () => {
		expect(slugOf("!!!")).toBe("item");
	});
});

describe("agendaOf", () => {
	it("lists the level-2 headings with their offsets and anchors, repeated titles numbered", () => {
		const text = "# Title\n\n## Welcome\n\ntext\n\n### Sub\n\n## Welcome\n";
		expect(agendaOf(tree(text))).toEqual([
			{
				position: 0,
				title: "Welcome",
				internal: false,
				internalTitle: null,
				anchor: "welcome",
				startOffset: text.indexOf("## Welcome"),
			},
			{
				position: 1,
				title: "Welcome",
				internal: false,
				internalTitle: null,
				anchor: "welcome-2",
				startOffset: text.lastIndexOf("## Welcome"),
			},
		]);
	});

	it("keeps the real heading of an internal item out of its public title", () => {
		const text =
			'## Open\n\n## Secret salaries {internal title="Personnel"}\n\nA\n\n## Next\n';
		const [open, secret, next] = agendaOf(tree(text));
		expect(open?.internal).toBe(false);
		expect(secret).toMatchObject({
			internal: true,
			title: "Personnel",
			internalTitle: "Secret salaries",
			anchor: "internal-1",
			position: 1,
		});
		expect(next).toMatchObject({ internal: false, anchor: "next" });
	});

	it("gives an internal heading without a title attribute its text as the public title, as the placeholder does", () => {
		const [item] = agendaOf(tree("## Secret {internal}\n"));
		expect(item).toMatchObject({ title: "Secret", internalTitle: "Secret" });
	});

	it("gives an item inside an internal fence-less scope without a title an empty one", () => {
		const [item] = agendaOf(tree("# {internal}\n\n## Inner\n"));
		expect(item).toMatchObject({ internal: true, internalTitle: "Inner" });
	});

	it("gives the items of one scope distinct anchors and the scope's title", () => {
		const text = '# Part {internal title="Closed"}\n\n## One\n\n## Two\n';
		const rows = agendaOf(tree(text));
		expect(rows.map((r) => r.internal)).toEqual([true, true]);
		expect(rows.map((r) => r.title)).toEqual(["Closed", "Closed"]);
		expect(new Set(rows.map((r) => r.anchor)).size).toBe(2);
		expect(rows.every((r) => /^internal-\d+$/.test(r.anchor))).toBe(true);
	});

	it("never gives a public item an anchor that looks like an internal one", () => {
		const rows = agendaOf(tree("## Internal 1\n\n## Hidden {internal}\n"));
		expect(rows[0]?.anchor).toBe("internal-1-2");
		expect(rows[1]?.anchor).toBe("internal-1");
		expect(new Set(rows.map((r) => r.anchor)).size).toBe(2);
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
