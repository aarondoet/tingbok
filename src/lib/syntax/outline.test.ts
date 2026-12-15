import { describe, expect, it } from "vitest";
import { agendaOutline, sameOutline } from "./outline.ts";

describe("agendaOutline", () => {
	it("lists the titles of the agenda headings in document order", () => {
		const text = "---\ntitle: x\n---\nIntro\n\n## First\n\nbody\n\n## Second\n";
		expect(agendaOutline(text)).toEqual(["## First", "## Second"]);
	});

	it("keeps the heading line as written, trailing blanks removed", () => {
		expect(agendaOutline("## Budget {internal}   \n\n## Vote\n")).toEqual([
			"## Budget {internal}",
			"## Vote",
		]);
	});

	it("is empty for a text without agenda headings", () => {
		expect(agendaOutline("")).toEqual([]);
		expect(agendaOutline("# Title\n\n### Sub\n\nText")).toEqual([]);
	});

	it("ignores a heading inside a code fence", () => {
		const text = "## Real\n\n```md\n## Not a heading\n```\n";
		expect(agendaOutline(text)).toEqual(["## Real"]);
	});

	it("counts a heading at the very start of the text", () => {
		expect(agendaOutline("## Only\n")).toEqual(["## Only"]);
	});

	it("reads a last heading that has no line ending", () => {
		expect(agendaOutline("## A\n\n## Last")).toEqual(["## A", "## Last"]);
	});

	it("ignores a level-three heading and a heading that is not at column 0", () => {
		expect(agendaOutline("## A\n\n### B\n\n  ## C\n")).toEqual(["## A"]);
	});
});

describe("sameOutline", () => {
	it("is true for equal titles in the same order", () => {
		expect(sameOutline(["## A", "## B"], ["## A", "## B"])).toBe(true);
	});

	it("is false when a title changes, a heading is added or removed, or the order changes", () => {
		expect(sameOutline(["## A", "## B"], ["## A", "## C"])).toBe(false);
		expect(sameOutline(["## A", "## B"], ["## A"])).toBe(false);
		expect(sameOutline(["## A"], ["## A", "## B"])).toBe(false);
		expect(sameOutline(["## A", "## B"], ["## B", "## A"])).toBe(false);
	});
});
