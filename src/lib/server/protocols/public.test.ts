import { describe, expect, it } from "vitest";
import { frontMatterOf } from "./public.ts";

describe("frontMatterOf", () => {
	it("reads an object block and ignores everything else", () => {
		expect(frontMatterOf("---\ntitle: A\n---\n\nbody")).toEqual({ title: "A" });
		expect(frontMatterOf("no block")).toEqual({});
		expect(frontMatterOf("---\n- a\n- b\n---\n")).toEqual({});
		expect(frontMatterOf("---\ntext\n---\n")).toEqual({});
		expect(frontMatterOf("---\na: [unclosed\n---\n")).toEqual({});
	});
});
