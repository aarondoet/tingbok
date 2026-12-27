import { describe, expect, it } from "vitest";
import { type RunDirectoryHook, lintDirectoryFrom } from "./directory.ts";

describe("the lint directory", () => {
	it("joins the lists of every provider, in the order they answered", async () => {
		const asked: unknown[] = [];
		const run: RunDirectoryHook = async (point, payload) => {
			asked.push([point, payload]);
			return [[{ name: "max" }], [{ name: "executive", archived: true }]];
		};
		expect(await lintDirectoryFrom(run)).toEqual([
			{ name: "max" },
			{ name: "executive", archived: true },
		]);
		expect(asked).toEqual([["lint.directory", {}]]);
	});

	it("is empty when the provider knows nobody, and absent without a provider", async () => {
		expect(await lintDirectoryFrom(async () => [[]])).toEqual([]);
		expect(await lintDirectoryFrom(async () => [])).toBeUndefined();
	});
});
