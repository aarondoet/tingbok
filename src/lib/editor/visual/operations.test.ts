import { describe, expect, it } from "vitest";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	levelSource,
	prefixSource,
	setInternalSource,
	wrapSpan,
} from "./operations.ts";

const registry = createSyntaxRegistry([]);

describe("setInternalSource", () => {
	it("adds the internal flag to a heading's brace group", () => {
		expect(setInternalSource("## Budget", registry, true)).toBe(
			"## Budget {internal}",
		);
		expect(setInternalSource('## Budget {title="Money"}', registry, true)).toBe(
			'## Budget {title="Money" internal}',
		);
	});

	it("removes the internal flag from a heading and keeps its other attributes", () => {
		expect(setInternalSource("## Budget {internal}", registry, false)).toBe(
			"## Budget",
		);
		expect(
			setInternalSource('## Budget {title="Money" internal}', registry, false),
		).toBe('## Budget {title="Money"}');
	});

	it("leaves a heading unchanged when the flag already has the wanted state", () => {
		expect(setInternalSource("## Budget {internal}", registry, true)).toBe(
			"## Budget {internal}",
		);
		expect(setInternalSource("## Budget", registry, false)).toBe("## Budget");
	});

	it("wraps any other block in an internal fence", () => {
		expect(setInternalSource("Paragraph", registry, true)).toBe(
			"```internal\nParagraph\n```",
		);
	});

	it("uses a longer fence when the block holds one", () => {
		expect(setInternalSource("```code\nx\n```", registry, true)).toBe(
			"````internal\n```code\nx\n```\n````",
		);
	});

	it("unwraps an internal fence, dropping its front matter", () => {
		expect(setInternalSource("```internal\nBody\n```", registry, false)).toBe(
			"Body",
		);
		expect(
			setInternalSource(
				"```internal\n---\ntitle: Contract\n---\nBody\n```",
				registry,
				false,
			),
		).toBe("Body");
	});

	it("keeps an internal fence when it is asked to stay internal", () => {
		expect(setInternalSource("```internal\nBody\n```", registry, true)).toBe(
			"```internal\nBody\n```",
		);
	});

	it("refuses to unmark a block that is not a mark of its own", () => {
		expect(setInternalSource("Paragraph", registry, false)).toBeUndefined();
	});

	it("refuses an empty source", () => {
		expect(setInternalSource("", registry, true)).toBeUndefined();
	});
});

describe("wrapSpan", () => {
	it("wraps a span in a marker", () => {
		expect(wrapSpan("a word here", 2, 6, "**")).toBe("a **word** here");
	});

	it("refuses an empty span", () => {
		expect(wrapSpan("text", 2, 2, "*")).toBeUndefined();
	});
});

describe("levelSource", () => {
	it("sets, changes and removes a heading's marker", () => {
		expect(levelSource("Plain", 2)).toBe("## Plain");
		expect(levelSource("## Plain", 3)).toBe("### Plain");
		expect(levelSource("### Plain", 0)).toBe("Plain");
	});

	it("keeps a heading's attribute group", () => {
		expect(levelSource('## Plan {internal title="x"}', 3)).toBe(
			'### Plan {internal title="x"}',
		);
	});
});

describe("prefixSource", () => {
	it("adds a prefix to every line, and removes it when every line has it", () => {
		expect(prefixSource("one\ntwo", "- ")).toBe("- one\n- two");
		expect(prefixSource("- one\n- two", "- ")).toBe("one\ntwo");
	});

	it("adds the prefix when only some lines have it", () => {
		expect(prefixSource("- one\ntwo", "- ")).toBe("- - one\n- two");
	});
});

describe("setInternalSource edge cases", () => {
	it("wraps a setext heading in an internal fence, since it has no ATX marker to flag", () => {
		expect(setInternalSource("Budget\n===", registry, true)).toBe(
			"```internal\nBudget\n===\n```",
		);
	});

	it("adds the flag to an empty brace group, and keeps other flags when it removes it", () => {
		expect(setInternalSource("## Budget {}", registry, true)).toBe(
			"## Budget {internal}",
		);
		expect(
			setInternalSource("## Budget {plain internal}", registry, false),
		).toBe("## Budget {plain}");
	});

	it("keeps the text that follows a heading's brace group when it changes the flag", () => {
		expect(
			setInternalSource("## Budget {internal} tail", registry, false),
		).toBe("## Budget tail");
	});
});
