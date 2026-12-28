import { describe, expect, it } from "vitest";
import type { ProtocolDraft } from "../plugin/protocol-writes.ts";
import { createProtocolDraft } from "../runtime/protocol-draft.ts";
import { testDraftEngine, withoutInternalItems } from "./draft-engine.ts";

const TEXT = `---
date: 2026-12-24
present: ["anna"]
---

# Board

## Opening

Welcome.

## Budget {#A-1}

\`\`\`motion
---
votes: "5/1/2"
---
## Not an item
\`\`\`

## Staff {internal title="Personnel"}

Secret.

~~~note
Raise
~~~
`;

const draftOf = (text: string) => createProtocolDraft(testDraftEngine, text);
const after = (text: string, change: (draft: ProtocolDraft) => void) => {
	const draft = draftOf(text);
	change(draft);
	return draft.text;
};
const refusedWith = (code: string) => expect.objectContaining({ code });

describe("reading a draft", () => {
	it("gives the front matter, the agenda and the blocks, internal parts included", () => {
		const draft = draftOf(TEXT);
		expect(draft.frontMatter).toEqual({
			date: "2026-12-24",
			present: ["anna"],
		});
		expect(draft.agenda).toEqual([
			{
				anchor: "opening",
				title: "Opening",
				internal: false,
				content: "Welcome.",
			},
			{
				anchor: "budget",
				title: "Budget",
				internal: false,
				content: expect.stringContaining("## Not an item"),
			},
			{
				anchor: "internal-1",
				title: "Staff",
				internal: true,
				content: "Secret.\n\n~~~note\nRaise\n~~~",
			},
		]);
		expect(draft.blocks()).toEqual([
			{
				position: 0,
				lang: "motion",
				internal: false,
				data: { votes: "5/1/2" },
				body: "## Not an item",
			},
			{ position: 1, lang: "note", internal: true, data: {}, body: "Raise" },
		]);
		expect(draft.blocks("note")).toHaveLength(1);
	});

	it("reads a text without any of it, equal titles, titles without letters and an open fence", () => {
		expect(draftOf("").frontMatter).toEqual({});
		expect(draftOf("").agenda).toEqual([]);
		expect(
			draftOf("---\nopen: 1\n\n## A\n\n## A\n\n## ???\n").agenda.map(
				({ anchor }) => anchor,
			),
		).toEqual(["a", "a-2", "item"]);
		expect(draftOf("```note\nleft open").blocks()[0]).toMatchObject({
			body: "left open",
		});
		expect(draftOf("---\n- odd\n---\n").frontMatter).toEqual({});
	});

	it("leaves the internal items out of the public text", () => {
		expect(withoutInternalItems("## A\n\n## B {internal}\n\nx\n\n## C\n")).toBe(
			"## A\n\n## C\n",
		);
	});
});

describe("changing the front matter", () => {
	it("sets, adds and removes a key, and writes a front matter where there was none", () => {
		expect(
			after("---\na: 1\nb: 2\n---\nText\n", (draft) => {
				draft.setFrontMatter("a", ["x"]);
				draft.setFrontMatter("c", true);
				draft.setFrontMatter("b", undefined);
			}),
		).toBe('---\na: ["x"]\nc: true\n---\nText\n');
		expect(after("Text\n", (draft) => draft.setFrontMatter("a", 1))).toBe(
			"---\na: 1\n---\n\nText\n",
		);
		expect(
			after("Text\n", (draft) => draft.setFrontMatter("a", undefined)),
		).toBe("Text\n");
	});
});

describe("changing the agenda", () => {
	const THREE = "Intro\n\n## A\n\none\n\n## B\n\ntwo\n\n## C\n\nthree\n";

	it("adds an item at the end, before and after another one, and to a text without items", () => {
		expect(
			after(THREE, (draft) => {
				draft.addItem({ title: "End", content: "\n\nlast\n\n" });
				draft.addItem({ title: "First", before: "a" });
				draft.addItem({ title: "Second", content: "s", after: "a" });
			}),
		).toBe(
			"Intro\n\n## First\n\n## A\n\none\n\n## Second\n\ns\n\n## B\n\ntwo\n\n## C\n\nthree\n\n## End\n\nlast\n",
		);
		expect(after("", (draft) => draft.addItem({ title: "A" }))).toBe("## A\n");
		expect(after("Intro", (draft) => draft.addItem({ title: "A" }))).toBe(
			"Intro\n\n## A\n",
		);
	});

	it("changes a title, which keeps the attributes unless the new one has its own, and a content", () => {
		const text = "## A {internal}\n\none\n\n## B\n\ntwo\n";
		expect(
			after(text, (draft) => draft.updateItem("internal-1", { title: "Pay" })),
		).toBe("## Pay {internal}\n\none\n\n## B\n\ntwo\n");
		expect(
			after(text, (draft) =>
				draft.updateItem("internal-1", { title: "Pay {#A-1}" }),
			),
		).toBe("## Pay {#A-1}\n\none\n\n## B\n\ntwo\n");
		expect(
			after(text, (draft) => {
				draft.updateItem("internal-1", { content: "new" });
				draft.updateItem("b", { title: "Bee", content: "" });
			}),
		).toBe("## A {internal}\n\nnew\n\n## Bee\n");
	});

	it("moves an item, and leaves one that is already there", () => {
		expect(after(THREE, (draft) => draft.moveItem("a", {}))).toBe(
			"Intro\n\n## B\n\ntwo\n\n## C\n\nthree\n\n## A\n\none\n",
		);
		expect(after(THREE, (draft) => draft.moveItem("c", { before: "b" }))).toBe(
			"Intro\n\n## A\n\none\n\n## C\n\nthree\n\n## B\n\ntwo\n",
		);
		expect(after(THREE, (draft) => draft.moveItem("a", { after: "b" }))).toBe(
			"Intro\n\n## B\n\ntwo\n\n## A\n\none\n\n## C\n\nthree\n",
		);
		for (const place of [{ before: "b" }, { after: "a" }, { before: "a" }]) {
			expect(after(THREE, (draft) => draft.moveItem("a", place))).toBe(THREE);
		}
	});

	it("removes an item, and the last one of a text", () => {
		expect(after(THREE, (draft) => draft.removeItem("b"))).toBe(
			"Intro\n\n## A\n\none\n\n## C\n\nthree\n",
		);
		expect(after(THREE, (draft) => draft.removeItem("c"))).toBe(
			"Intro\n\n## A\n\none\n\n## B\n\ntwo\n",
		);
		expect(after("Intro\n\n## A\n", (draft) => draft.removeItem("a"))).toBe(
			"Intro\n",
		);
		expect(after("## A\n", (draft) => draft.removeItem("a"))).toBe("");
	});

	it("refuses an unknown item, and a title that is not one line of text", () => {
		const draft = draftOf(THREE);
		for (const call of [
			() => draft.removeItem("zz"),
			() => draft.updateItem("zz", {}),
			() => draft.moveItem("a", { after: "zz" }),
			() => draft.addItem({ title: "x", before: "zz" }),
		]) {
			expect(call).toThrow(refusedWith("agenda-item-not-found"));
		}
		for (const title of ["", "  ", "one\n## two"]) {
			expect(() => draft.addItem({ title })).toThrow(
				refusedWith("invalid-input"),
			);
		}
		expect(draft.text).toBe(THREE);
	});

	it("refuses a content that would change other items, and leaves the text as it was", () => {
		const draft = draftOf(THREE);
		for (const content of ["```\nleft open", "text\n\n## Another"]) {
			expect(() => draft.updateItem("a", { content })).toThrow(
				refusedWith("append-changes-agenda"),
			);
			expect(() => draft.addItem({ title: "x", content, before: "a" })).toThrow(
				refusedWith("append-changes-agenda"),
			);
		}
		expect(draft.text).toBe(THREE);
	});
});

describe("changing blocks and the whole text", () => {
	it("writes a block's front matter and body, one of them, or none", () => {
		const text = "```note\n---\nby: anna\n---\nBody\n```\n\n~~~x\n~~~\n";
		expect(
			after(text, (draft) => draft.updateBlock(0, { data: { by: "ben" } })),
		).toBe('```note\n---\nby: "ben"\n---\nBody\n```\n\n~~~x\n~~~\n');
		expect(
			after(text, (draft) => {
				draft.updateBlock(0, { data: {}, body: "" });
				draft.updateBlock(1, { body: "y" });
			}),
		).toBe("```note\n```\n\n~~~x\ny\n~~~\n");
		expect(() => draftOf(text).updateBlock(2, {})).toThrow(
			refusedWith("invalid-input"),
		);
	});

	it("takes any text", () => {
		expect(after(TEXT, (draft) => draft.setText("new"))).toBe("new");
	});
});

describe("the IDs of a draft", () => {
	const text = `See [[M-1]].

\`\`\`motion
---
id: "M-1"
votes: "5/1/2"
---
\`\`\`

- [ ] Order paper {#T-1 due=2027-01-01}
- [x] Ask {#T-2}
`;

	it("are read and renamed in blocks, task lines and references", () => {
		expect(draftOf(text).ids).toEqual([
			{ id: "M-1", kind: "reference" },
			{ id: "M-1", kind: "item" },
			{ id: "T-1", kind: "item" },
			{ id: "T-2", kind: "item" },
		]);
		const renamed = after(text, (draft) =>
			draft.renameIds({ "M-1": "M-7", "T-1": "T-2", "T-2": "T-1" }),
		);
		expect(renamed).toBe(
			text
				.replaceAll("M-1", "M-7")
				.replace("#T-1 due", "#T-2 due")
				.replace("Ask {#T-2}", "Ask {#T-1}"),
		);
	});

	it("stay as they are without a new name", () => {
		expect(after(text, (draft) => draft.renameIds({ X: "Y" }))).toBe(text);
	});

	it("go away with null", () => {
		expect(
			after(text, (draft) =>
				draft.renameIds({ "M-1": null, "T-1": null, "T-2": null }),
			),
		).toBe(`See M-1.

\`\`\`motion
---
votes: "5/1/2"
---
\`\`\`

- [ ] Order paper {due=2027-01-01}
- [x] Ask
`);
	});
});

it("puts text in the place of a block", () => {
	expect(
		after("One\n\n```note\nRaise\n```\n\nTwo\n", (draft) =>
			draft.replaceBlock(0, "A line.\n"),
		),
	).toBe("One\n\nA line.\n\nTwo\n");
});
