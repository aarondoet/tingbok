import { describe, expect, it } from "vitest";
import { pageItems } from "./pagination.ts";

describe("pageItems", () => {
	it("lists every page when there are few", () => {
		expect(pageItems(1, 1)).toEqual([1]);
		expect(pageItems(3, 5)).toEqual([1, 2, 3, 4, 5]);
		expect(pageItems(1, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
	});

	it("keeps the first and last page and a window around the current one", () => {
		expect(pageItems(10, 20)).toEqual([1, "gap", 9, 10, 11, "gap", 20]);
		expect(pageItems(1, 20)).toEqual([1, 2, 3, 4, 5, "gap", 20]);
		expect(pageItems(20, 20)).toEqual([1, "gap", 16, 17, 18, 19, 20]);
	});

	it("shows a single skipped page instead of a gap", () => {
		expect(pageItems(4, 20)).toEqual([1, 2, 3, 4, 5, "gap", 20]);
		expect(pageItems(5, 20)).toEqual([1, "gap", 4, 5, 6, "gap", 20]);
		expect(pageItems(17, 20)).toEqual([1, "gap", 16, 17, 18, 19, 20]);
	});

	it("always has seven items once there are more than seven pages", () => {
		for (let page = 1; page <= 30; page++) {
			expect(pageItems(page, 30)).toHaveLength(7);
		}
	});

	it("clamps an out-of-range page and handles no pages", () => {
		expect(pageItems(0, 3)).toEqual([1, 2, 3]);
		expect(pageItems(99, 20)).toEqual(pageItems(20, 20));
		expect(pageItems(1, 0)).toEqual([]);
	});
});
