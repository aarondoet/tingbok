import { describe, expect, it } from "vitest";
import { forEachPointer, setPointer } from "./pointer.ts";

describe("setPointer", () => {
	it("switches between touch and mouse media queries", async () => {
		await setPointer("coarse");
		expect(matchMedia("(pointer: coarse)").matches).toBe(true);
		expect(matchMedia("(any-pointer: coarse)").matches).toBe(true);
		expect(matchMedia("(hover: none)").matches).toBe(true);
		await setPointer("fine");
		expect(matchMedia("(pointer: fine)").matches).toBe(true);
		expect(matchMedia("(hover: hover)").matches).toBe(true);
	});

	it("runs a check once per mode and ends with a mouse", async () => {
		const seen: [string, boolean][] = [];
		await forEachPointer(async (mode) => {
			seen.push([mode, matchMedia("(pointer: coarse)").matches]);
		});
		expect(seen).toEqual([
			["fine", false],
			["coarse", true],
		]);
		expect(matchMedia("(pointer: fine)").matches).toBe(true);
	});
});
