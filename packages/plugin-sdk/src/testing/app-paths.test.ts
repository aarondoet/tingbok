import { describe, expect, it } from "vitest";
import { assets, base, match, resolve } from "./app-paths.ts";

describe("the stand-in for $app/paths", () => {
	it("serves an app at the root of its site", () => {
		expect(base).toBe("");
		expect(assets).toBe("");
		expect(resolve("/protocols")).toBe("/protocols");
	});

	it("knows no route", async () => {
		await expect(match()).resolves.toBeNull();
	});
});
