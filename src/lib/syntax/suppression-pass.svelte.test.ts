/*
 * The suppression pass in the browser project: the same golden lint as the node project, compared
 * with the same expected summary (the pass is pure and isomorphic).
 */
import { describe, expect, it } from "vitest";
import { GOLDEN_EXPECTED, goldenSummary } from "./suppression-pass.golden.ts";

describe("suppression pass in the browser", () => {
	it("gives the golden result of the node project", () => {
		expect(goldenSummary()).toEqual(GOLDEN_EXPECTED);
	});
});
