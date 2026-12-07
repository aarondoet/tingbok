import { describe, expect, it } from "vitest";
import {
	literalCount,
	matchSegments,
	parseRoutePath,
	RoutePathError,
	sameShape,
} from "./routes.ts";

describe("parseRoutePath", () => {
	it("parses names and :parameters into segments", () => {
		expect(parseRoutePath("/")).toEqual([]);
		expect(parseRoutePath("/tasks/:id")).toEqual([
			{ literal: "tasks" },
			{ param: "id" },
		]);
		expect(parseRoutePath("/v1.2/item_x")).toEqual([
			{ literal: "v1.2" },
			{ literal: "item_x" },
		]);
	});

	it("refuses a path that does not start with a slash", () => {
		expect(() => parseRoutePath("tasks")).toThrow(RoutePathError);
	});

	it("refuses a segment that is neither a name nor a parameter", () => {
		expect(() => parseRoutePath("/Tasks")).toThrow(RoutePathError);
		expect(() => parseRoutePath("/a//b")).toThrow(RoutePathError);
		expect(() => parseRoutePath("/:1bad")).toThrow(RoutePathError);
	});
});

describe("matchSegments", () => {
	it("returns the parameters of an exact match", () => {
		const pattern = parseRoutePath("/tasks/:id");
		expect(matchSegments(pattern, ["tasks", "9"])).toEqual({ id: "9" });
	});

	it("refuses a different length or literal", () => {
		const pattern = parseRoutePath("/tasks/:id");
		expect(matchSegments(pattern, ["tasks"])).toBeUndefined();
		expect(matchSegments(pattern, ["people", "9"])).toBeUndefined();
	});
});

describe("sameShape and literalCount", () => {
	it("treats parameters as interchangeable and literals as exact", () => {
		expect(sameShape(parseRoutePath("/a/:x"), parseRoutePath("/a/:y"))).toBe(
			true,
		);
		expect(sameShape(parseRoutePath("/a/:x"), parseRoutePath("/a/b"))).toBe(
			false,
		);
		expect(sameShape(parseRoutePath("/a/b"), parseRoutePath("/a/c"))).toBe(
			false,
		);
		expect(sameShape(parseRoutePath("/a"), parseRoutePath("/a/b"))).toBe(false);
		expect(sameShape(parseRoutePath("/a/b"), parseRoutePath("/:x/b"))).toBe(
			false,
		);
	});

	it("counts the literal segments", () => {
		expect(literalCount(parseRoutePath("/a/:x/b"))).toBe(2);
	});
});
