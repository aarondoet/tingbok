import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	DEFAULT_LAYOUT,
	isLayout,
	LAYOUTS,
	LayoutChoice,
	panesOf,
	type Layout,
} from "./layout.ts";

describe("layouts (SPEC 7.1)", () => {
	it("offers the five layouts of the spec, source with preview by default", () => {
		expect(LAYOUTS).toEqual([
			"visual",
			"source",
			"source-preview",
			"visual-source",
			"all",
		]);
		expect(DEFAULT_LAYOUT).toBe("source-preview");
	});

	it("shows the panes of each layout", () => {
		const expected: Record<
			Layout,
			{ visual: boolean; source: boolean; preview: boolean }
		> = {
			visual: { visual: true, source: false, preview: false },
			source: { visual: false, source: true, preview: false },
			"source-preview": { visual: false, source: true, preview: true },
			"visual-source": { visual: true, source: true, preview: false },
			all: { visual: true, source: true, preview: true },
		};
		for (const layout of LAYOUTS) {
			expect(panesOf(layout)).toEqual(expected[layout]);
		}
	});

	it("always keeps an editing pane, so no layout is preview-only", () => {
		for (const layout of LAYOUTS) {
			const panes = panesOf(layout);
			expect(panes.visual || panes.source).toBe(true);
		}
	});

	it("accepts the five names and refuses anything else", () => {
		for (const layout of LAYOUTS) {
			expect(v.safeParse(LayoutChoice, layout).success).toBe(true);
		}
		expect(v.safeParse(LayoutChoice, "preview").success).toBe(false);
		expect(v.safeParse(LayoutChoice, "").success).toBe(false);
		expect(v.safeParse(LayoutChoice, 3).success).toBe(false);
	});
});

describe("isLayout", () => {
	it("accepts the five layouts only", () => {
		for (const layout of LAYOUTS) expect(isLayout(layout)).toBe(true);
		expect(isLayout("preview")).toBe(false);
		expect(isLayout("toString")).toBe(false);
	});
});
