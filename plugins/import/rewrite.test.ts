import { describe, expect, it } from "vitest";
import { protocolDraft } from "../../tests/helpers/protocol-draft.ts";
import { itemNumbers, rewrite } from "./rewrite.ts";

const NEW = "---\ndate: 2026-01-05 18:30\n---\n";
const draftOf = (text: string) =>
	protocolDraft(text, ["motion", "todo", "meeting"]);

function rewritten(
	text: string,
	numbers: Record<string, string> = {},
	meetingText: Parameters<typeof rewrite>[1]["meetingText"] = () => undefined,
) {
	const draft = draftOf(NEW);
	const leftOut = rewrite(draft, {
		text,
		numbers: new Map(Object.entries(numbers)),
		meetingText,
	});
	return { text: draft.text, leftOut };
}

const TEXT = `---
date: 2026-01-05 18:30
attendees:
  - anna
  - P-1
  - person: P-2
---

## Budget

\`\`\`motion
---
id: M-1
---
We agree.
\`\`\`

- [ ] Follow up on [[M-1]] {#T-4}
- [ ] Clean up {#garden}

See [[M-1]], [[T-9]] and [[X-3]].
`;

describe("itemNumbers", () => {
	it("lists the items by namespace, each once, and no reference", () => {
		expect(
			itemNumbers([
				{ id: "M-1", kind: "item" },
				{ id: "M-2", kind: "reference" },
				{ id: "T-4", kind: "item" },
				{ id: "M-1", kind: "item" },
				{ id: "M-3", kind: "item" },
				{ id: "intro", kind: "item" },
			]),
		).toEqual(
			new Map([
				["M", ["M-1", "M-3"]],
				["T", ["T-4"]],
			]),
		);
	});

	it("reads the items of a text", () => {
		expect(itemNumbers(draftOf(TEXT).ids)).toEqual(
			new Map([
				["M", ["M-1"]],
				["T", ["T-4"]],
			]),
		);
	});
});

describe("rewrite", () => {
	it("gives items, references and people their numbers here", () => {
		const { text, leftOut } = rewritten(TEXT, {
			"M-1": "M-40",
			"T-4": "T-7",
			"P-1": "P-9",
		});
		expect(text).toContain("id: M-40\n");
		expect(text).toContain("- [ ] Follow up on [[M-40]] {#T-7}");
		// A motion or todo that is not part of the import would be a dead link; other references are texts already.
		expect(text).toContain("See [[M-40]], T-9 and [[X-3]].");
		expect(text).toMatch(/attendees:\s+- anna\s+- P-9\n---/);
		expect(leftOut).toEqual(["P-2"]);
	});

	it("takes the number from an item that gets none", () => {
		const { text } = rewritten(TEXT);
		expect(text).toContain("```motion\nWe agree.\n```");
		expect(text).toContain(
			"- [ ] Follow up on M-1\n- [ ] Clean up {#garden}\n",
		);
	});

	it("changes nothing in a text without any of this", () => {
		const text =
			"---\ndate: 2026-01-05 18:30\nend: 2026-01-06 01:00\n---\n\n# Notes\n\nText.\n";
		expect(rewritten(text)).toEqual({ text, leftOut: [] });
	});

	it("keeps the date somebody chose, and drops an end on another day", () => {
		expect(rewritten("Only text.\n").text).toBe(
			"---\ndate: 2026-01-05 18:30\n---\n\nOnly text.\n",
		);
		expect(
			rewritten("---\ndate: 2025-01-05\nend: 2025-01-06 01:00\n---\n").text,
		).not.toContain("end");
		expect(
			rewritten('---\ndate: 2025-01-05\nend: "20:15"\n---\n').text,
		).toContain("20:15");
	});

	it("puts text in the place of the meetings it is given one for", () => {
		const meeting = (date: string) =>
			`\`\`\`meeting\n---\ndate: ${date}\n---\n\`\`\`\n`;
		const { text } = rewritten(
			[
				meeting("2026-02-01"),
				meeting("2030-01-01"),
				meeting("2026-03-01"),
			].join("\n"),
			{},
			({ data }) =>
				String(data.date) < "2027" ? `Was on ${data.date}` : undefined,
		);
		expect(text).toContain(
			`Was on 2026-02-01\n\n${meeting("2030-01-01")}\nWas on 2026-03-01\n`,
		);
	});
});
