import { describe, expect, it } from "vitest";
import { createPublicFolds } from "./public-folds.svelte.ts";

describe("createPublicFolds", () => {
	it("toggles a heading and expands every heading", () => {
		const folds = createPublicFolds();
		folds.toggle(10);
		expect([...folds.starts]).toEqual([10]);
		folds.toggle(10);
		expect([...folds.starts]).toEqual([]);
		folds.collapseAll([10, 20]);
		expect([...folds.starts].sort()).toEqual([10, 20]);
		folds.expandAll();
		expect([...folds.starts]).toEqual([]);
	});

	it("drops entries that no longer start a heading", () => {
		const folds = createPublicFolds();
		folds.collapseAll([5, 10, 20]);
		folds.retain([10, 30]);
		expect([...folds.starts]).toEqual([10]);
	});
});
