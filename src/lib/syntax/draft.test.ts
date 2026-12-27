import type { ProtocolDraft } from "@tingbok/plugin-sdk";
import { createProtocolDraft } from "@tingbok/plugin-sdk/runtime";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { draftEngine } from "./draft.ts";
import { createSyntaxRegistry } from "./registry.ts";

const registry = createSyntaxRegistry([
	{
		pluginId: "test:notes",
		contribution: {
			lang: "note",
			aliases: ["memo"],
			body: "text",
			schema: v.looseObject({}),
		},
	},
	{
		pluginId: "test:motions",
		contribution: { lang: "motion", schema: v.looseObject({}) },
	},
]);
const draftOf = (text: string) =>
	createProtocolDraft(draftEngine(registry), text);
const after = (text: string, change: (draft: ProtocolDraft) => void) => {
	const draft = draftOf(text);
	change(draft);
	return draft.text;
};
const refusedWith = (code: string) => expect.objectContaining({ code });

describe("a draft on the document format", () => {
	it("reads headings of both forms with their attributes, and items of internal parts", () => {
		const draft = draftOf(
			`## One {#A-1} ##\n\nText\n\nTwo {internal title="Public"}\n---\n\nSecret\n`,
		);
		expect(draft.agenda).toMatchObject([
			{ anchor: "one", title: "One", internal: false, content: "Text" },
			{
				anchor: "internal-1",
				title: "Two",
				internal: true,
				content: "Secret",
			},
		]);
		draft.updateItem("internal-1", { title: "Second" });
		expect(draft.text).toBe(
			`## One {#A-1} ##\n\nText\n\n## Second {internal title="Public"}\n\nSecret\n`,
		);
	});

	it("reads the blocks at any depth under their type's own name, and leaves an unreadable one out", () => {
		const text = [
			"```memo",
			"---",
			"by: anna",
			"---",
			"Raw *text*",
			"```",
			"",
			"```motion",
			"---",
			"votes: [",
			"---",
			"```",
			"",
			"````internal",
			"```motion",
			"---",
			"votes: 5/1/2 # counted twice",
			"---",
			"We *agree*.",
			"```",
			"````",
			"",
		].join("\n");
		const draft = draftOf(text);
		expect(draft.blocks()).toMatchObject([
			{
				position: 0,
				lang: "note",
				internal: false,
				data: { by: "anna" },
				body: "Raw *text*",
			},
			{ position: 1, lang: "internal", internal: true },
			{
				position: 2,
				lang: "motion",
				internal: true,
				data: { votes: "5/1/2" },
				body: "We *agree*.\n",
			},
		]);
		draft.updateBlock(2, { data: { votes: "5/1/2", status: "accepted" } });
		draft.updateBlock(0, { body: "Other" });
		expect(draft.text).toContain(
			"votes: 5/1/2 # counted twice\nstatus: accepted",
		);
		expect(draft.text).toContain("```memo\n---\nby: anna\n---\nOther\n```");
		const unchanged = draft.text;
		draft.updateBlock(1, {});
		expect(draft.text).toBe(unchanged);
	});

	it("changes the front matter and keeps its comments, and refuses one that is no mapping", () => {
		expect(
			after("---\ndate: 2026-12-24 # moved\n---\n\nText\n", (draft) =>
				draft.setFrontMatter("place", "Hall"),
			),
		).toBe("---\ndate: 2026-12-24 # moved\nplace: Hall\n---\n\nText\n");
		expect(after("Text\n", (draft) => draft.setFrontMatter("a", 1))).toContain(
			"a: 1",
		);
		expect(
			after("Text\n", (draft) => draft.setFrontMatter("a", undefined)),
		).toBe("Text\n");
		expect(draftOf("---\n---\n\nText\n").frontMatter).toEqual({});
		for (const broken of [
			"---\n- a\n---\n",
			"---\na: [\n---\n",
			"---\n3\n---\n",
		]) {
			const draft = draftOf(broken);
			expect(draft.frontMatter).toEqual({});
			expect(() => draft.setFrontMatter("a", 1)).toThrow(
				refusedWith("invalid-input"),
			);
		}
	});

	it("never takes an item out of the internal part around it", () => {
		const text = "## Open\n\n# Personnel {internal}\n\n## Pay\n\nSecret\n";
		const draft = draftOf(text);
		expect(draft.agenda.map(({ internal }) => internal)).toEqual([false, true]);
		const [open, pay] = draft.agenda;
		expect(() => draft.moveItem(pay!.anchor, { before: open!.anchor })).toThrow(
			refusedWith("append-changes-agenda"),
		);
		// The heading of the internal part stands in the first item's content.
		expect(() => draft.removeItem(open!.anchor)).toThrow(
			refusedWith("append-changes-agenda"),
		);
		expect(() => draft.updateItem(open!.anchor, { content: "" })).toThrow(
			refusedWith("append-changes-agenda"),
		);
		expect(draft.text).toBe(text);
		draft.updateItem(pay!.anchor, { title: "Wages", content: "Still secret" });
		expect(draft.agenda[1]).toMatchObject({ title: "Wages", internal: true });
	});
});
