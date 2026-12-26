import { describe, expect, it } from "vitest";
import { agendaOf, slugOf } from "./agenda.ts";
import { parse } from "./parse.ts";

const tree = (text: string) => parse(text);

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
