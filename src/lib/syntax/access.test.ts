import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
	internalAnchor,
	placeholderText,
	redactInternal,
	stableRedaction,
} from "./access.ts";
import { hasInternal } from "./internal.ts";
import { parse } from "./parse.ts";
import { serialize } from "./serialize.ts";
import { createSyntaxRegistry } from "./registry.ts";

const SECRET = "SECRET";

describe("the public version", () => {
	it("replaces a heading scope by one placeholder with the public title", () => {
		const text = [
			'## Salary review {internal title="Personnel matter"}',
			"",
			"- secret one",
			"",
			"## Open",
			"",
			"- ok",
			"",
		].join("\n");
		expect(redactInternal(text)).toBe(
			[
				"```internal",
				"---",
				"title: Personnel matter",
				"---",
				"```",
				"",
				"## Open",
				"",
				"- ok",
				"",
			].join("\n"),
		);
	});

	it("writes a list item's placeholder at column 0, between blank lines, where the list ends", () => {
		const text = '- a\n- secret {internal title="S"}\n- b\n';
		expect(redactInternal(text)).toBe(
			"- a\n\n```internal\n---\ntitle: S\n---\n```\n\n- b\n",
		);
	});

	it("writes a placeholder without front matter when the scope has no title", () => {
		expect(redactInternal("- a\n- secret {internal}\n")).toBe(
			"- a\n\n```internal\n```\n",
		);
	});

	it("hides an internal part of a task line that the compile gave an ID", () => {
		const compiled = "- [ ] Prepare {internal #T-31} SECRET {#T-1}\n";
		expect(redactInternal(compiled)).not.toContain(SECRET);
		expect(redactInternal(compiled)).toBe(
			redactInternal(compiled.replace("{#T-1}", "")),
		);
	});

	it("adds no trailing newline when the text has none", () => {
		expect(redactInternal("- a\n- secret {internal}")).toBe(
			"- a\n\n```internal\n```",
		);
	});

	it("replaces an internal fence, and a nested one from the start of its line", () => {
		const fence = "```internal\n---\ntitle: Contract\n---\nSECRET body\n```";
		expect(redactInternal(`${fence}\n`)).toBe(
			"```internal\n---\ntitle: Contract\n---\n```\n",
		);
		expect(redactInternal("- item\n\n  ```internal\n  SECRET\n  ```\n")).toBe(
			"- item\n\n```internal\n```\n",
		);
	});

	it("leaves a public text unchanged, and a placeholder is not redacted again", () => {
		const text = "## Public\n\n- item {#A-1}\n";
		expect(redactInternal(text)).toBe(text);
		const once = redactInternal('## A {internal title="T"}\n\n- SECRET\n');
		expect(redactInternal(once)).toBe(once);
		expect(hasInternal(parse(once))).toBe(false);
	});

	it("starts a placeholder at the start of the text, and inside a block quote in place", () => {
		expect(redactInternal('- secret {internal title="S"}\n- b\n')).toBe(
			"```internal\n---\ntitle: S\n---\n```\n\n- b\n",
		);
		expect(redactInternal("> - SECRET {internal}\n")).not.toContain("SECRET");
	});

	it("keeps an escaped brace group as text", () => {
		const text = "- Use \\{internal}\n";
		expect(redactInternal(text)).toBe(text);
	});

	it("uses the tree when it is given, and gives the same text", () => {
		const text = '## A {internal title="T"}\n\n- SECRET\n';
		expect(redactInternal(text, parse(text))).toBe(redactInternal(text));
	});

	it("gives every scope the anchor of its ordinal, and never anchors from text", () => {
		expect(internalAnchor(3)).toBe("internal-3");
		expect(placeholderText(undefined)).toBe("```internal\n```");
		expect(placeholderText("Two words")).toBe(
			"```internal\n---\ntitle: Two words\n---\n```",
		);
	});

	it("runs an internal fence in a list item to the end when the item does not hold its close", () => {
		// The body is not indented, so the list item ends before the fence closes: the rest is internal.
		expect(redactInternal("- ```internal\nSECRET\n")).toBe(
			"- \n\n```internal\n```\n",
		);
		expect(
			redactInternal("## Head\n\n- ```internal\nSECRET\n\n## Public\n"),
		).toBe("## Head\n\n- \n\n```internal\n```\n");
	});

	it("runs an unclosed internal fence in a block quote to the end", () => {
		expect(redactInternal("> ```internal\n> SECRET\n\nPublic\n")).toBe(
			"> \n\n```internal\n```\n",
		);
	});

	it("redacts a closed internal fence in a list item as before, and keeps the text after it", () => {
		expect(redactInternal("- ```internal\n  SECRET\n  ```\n\nPublic\n")).toBe(
			"- \n\n```internal\n```\n\nPublic\n",
		);
	});

	it("leaves no internal text of an unclosed fence in the public version, and is idempotent", () => {
		for (const text of [
			"- ```internal\nSECRET\n",
			"## Head\n\n- ```internal\nSECRET\n\n## Public\n",
			"> ```internal\n> SECRET\n\nPublic\n",
		]) {
			const once = redactInternal(text);
			expect(once).not.toContain(SECRET);
			expect(redactInternal(once)).toBe(once);
		}
	});

	it("keeps a malformed group's text out of the public version", () => {
		const text = "## Plan {internal SECRET words\n\n- SECRET item\n";
		const redacted = redactInternal(text);
		expect(redacted).not.toContain(SECRET);
		expect(redacted).toBe("```internal\n```\n");
	});
});

/** A protocol part with a secret of the given filler length, numbered so that no two parts share text. */
function part(kind: number, n: number, filler: number): string {
	const words = "w".repeat(filler);
	switch (kind) {
		case 0:
			return `Public line ${n}.`;
		case 1:
			return `## Heading ${n} {internal title="Public ${n}"}\n\n- ${SECRET}${n} ${words}\n\n### Sub ${n}\n\n- ${SECRET}${n}b`;
		case 2:
			return `## Plain heading ${n} {internal}\n\n- ${SECRET}${n} ${words}`;
		case 3:
			return `- Item ${n}\n  - ${SECRET}${n} ${words} {internal title="Child ${n}"}`;
		case 4:
			return `\`\`\`internal\n---\ntitle: Fence ${n}\n---\n${SECRET}${n} ${words}\n\`\`\``;
		case 5:
			return `\`\`\`internal\n---\ntitle: Placeholder ${n}\n---\n\`\`\``;
		default:
			return `- Outer ${n}\n\n  \`\`\`internal\n  ${SECRET}${n} ${words}\n  \`\`\``;
	}
}

/** A protocol from the kinds and fillers, one part per agenda block. */
function protocol(
	kinds: readonly number[],
	fillers: readonly number[],
): string {
	const parts = kinds.map((kind, index) =>
		part(kind, index, fillers[index] ?? 0),
	);
	return `${parts.join("\n\n")}\n`;
}

const kinds = fc.array(fc.integer({ min: 0, max: 6 }), {
	minLength: 1,
	maxLength: 8,
});
const fillers = fc.array(fc.integer({ min: 0, max: 40 }), {
	minLength: 8,
	maxLength: 8,
});

describe("redaction properties", () => {
	it("the public version holds no internal text", async () => {
		await fc.assert(
			fc.property(kinds, fillers, (ks, fs) => {
				const redacted = redactInternal(protocol(ks, fs));
				expect(redacted).not.toContain(SECRET);
			}),
		);
	});

	it("is idempotent, and its parse has no internal part", async () => {
		await fc.assert(
			fc.property(kinds, fillers, (ks, fs) => {
				const once = redactInternal(protocol(ks, fs));
				expect(redactInternal(once)).toBe(once);
				expect(hasInternal(parse(once))).toBe(false);
			}),
		);
	});

	it("an unindented body of an internal fence in a list never leaks, whatever follows", async () => {
		// Before the fence: lines that cannot open a code block or a quote around it.
		const before = fc.array(
			fc.constantFrom("", "text", "## Heading", "- item", "> quote"),
			{ maxLength: 6 },
		);
		const after = fc.array(
			fc.constantFrom(
				"",
				"Public",
				"## Public heading",
				"- public item",
				"  ```",
				"```",
				"  indented",
				"> quoted",
			),
			{ maxLength: 6 },
		);
		await fc.assert(
			fc.property(before, after, (lines, rest) => {
				const text =
					[...lines, "- ```internal", `${SECRET} body`, ...rest].join("\n") +
					"\n";
				const once = redactInternal(text);
				expect(once).not.toContain(SECRET);
				expect(redactInternal(once)).toBe(once);
			}),
		);
	});

	it("hides the size: scopes of different length redact to the same text", async () => {
		await fc.assert(
			fc.property(kinds, fillers, fillers, (ks, fs, other) => {
				expect(redactInternal(protocol(ks, fs))).toBe(
					redactInternal(protocol(ks, other)),
				);
			}),
		);
	});

	it("keeps the public text of a redacted protocol in canonical form", async () => {
		await fc.assert(
			fc.property(kinds, fillers, (ks, fs) => {
				const once = redactInternal(protocol(ks, fs));
				const registry = createSyntaxRegistry([]);
				expect(serialize(parse(once), registry)).toBe(once);
			}),
		);
	});

	it("parsing marker insertions never throws, and redaction is idempotent for them", async () => {
		const insertions = fc.constantFrom(
			"{",
			"}",
			"{internal",
			" internal}",
			"\\",
			"```",
			"- ",
			"## ",
			"\n",
			'"',
			"=",
			"#",
		);
		await fc.assert(
			fc.property(
				kinds,
				fillers,
				fc.array(fc.tuple(fc.nat(), insertions), { maxLength: 6 }),
				(ks, fs, edits) => {
					let text = protocol(ks, fs);
					for (const [at, insert] of edits) {
						const index = at % (text.length + 1);
						text = `${text.slice(0, index)}${insert}${text.slice(index)}`;
					}
					const tree = parse(text);
					const once = redactInternal(text, tree);
					expect(redactInternal(once)).toBe(once);
				},
			),
		);
	});
});

describe("a redaction that changes again", () => {
	it("settles on the text a second redaction leaves alone, for a public text that met a placeholder", () => {
		const text =
			" internal}{- Outer 0\n{internal\n-   ```internal\n  SECRET0 wwww\n  ```\n";
		const once = redactInternal(text);
		expect(once).not.toContain("SECRET0");
		expect(once).toBe(" \n\n```internal\n```\n");
		expect(redactInternal(once)).toBe(once);
	});

	it("hides the whole text as one placeholder when it does not settle within its passes", () => {
		expect(stableRedaction("- a\n", "- a\n", 0)).toBe("```internal\n```\n");
		expect(stableRedaction("- a", "- a", 0)).toBe("```internal\n```");
	});
});
