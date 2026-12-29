import type { TestProtocol } from "@tingbok/plugin-sdk/testing";
import { expect, it } from "vitest";
import { writeText } from "../../tests/helpers/minutes.ts";
import manifest from "./manifest.ts";
import { itemsOf } from "./notes.ts";

const itemsIn = (text: string) => {
	const protocol = {} as TestProtocol;
	writeText(protocol, text, manifest);
	return itemsOf(protocol.tree!);
};

it("reads the notes of each agenda item as plain text", () => {
	expect(
		itemsIn(`---
date: 2027-01-05
---

Before the agenda.

## The **budget**

We talked about \`money\`\\
and time.

- one
  - deeper
- two

\`\`\`motion
---
id: M-1
title: Chairs
result: accepted
---
Buy ten.
\`\`\`

\`\`\`ai-text
A text of the AI.
\`\`\`

### Details

More.

## Empty
`),
	).toEqual([
		{
			title: "The budget",
			internal: false,
			notes:
				"We talked about money\nand time.\n\n- one\n  - deeper\n- two\n\ntitle: Chairs\nresult: accepted\nBuy ten.\n\nDetails\n\nMore.",
		},
		{ title: "Empty", internal: false, notes: "" },
	]);
});

it("leaves internal parts out of the notes of a public item, and reads an internal item whole", () => {
	expect(
		itemsIn(`## Staff

Public.

- open
- secret one {internal}

\`\`\`internal
secret two
\`\`\`

## Real title {internal title="Personnel"}

secret three
`),
	).toEqual([
		{ title: "Staff", internal: false, notes: "Public.\n\n- open" },
		{ title: "Real title", internal: true, notes: "secret three" },
	]);
});

it("reads numbers in the front matter of a block, and nothing nested", () => {
	const block = {
		type: "block",
		access: "public",
		lang: "motion",
		frontMatter: { data: { id: "M-1", title: "Chairs", count: 12, votes: {} } },
		children: [],
	};
	const heading = {
		type: "heading",
		depth: 2,
		access: "public",
		children: [{ type: "text", access: "public", value: "Budget" }],
	};
	expect(
		itemsOf({ type: "root", children: [heading, block] } as never),
	).toEqual([
		{ title: "Budget", internal: false, notes: "title: Chairs\ncount: 12" },
	]);
});
