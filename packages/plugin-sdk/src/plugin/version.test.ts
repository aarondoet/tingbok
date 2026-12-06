import { describe, expect, it } from "vitest";
import {
	bumpVersion,
	compareVersions,
	isValidRange,
	isValidVersion,
	satisfiesRange,
} from "./version.ts";

describe("versions and ranges", () => {
	it("accepts SemVer 2.0 versions with pre-releases and build metadata", () => {
		expect(isValidVersion("1.4.0")).toBe(true);
		expect(isValidVersion("1.0.0-rc.1+build.5")).toBe(true);
	});

	it("rejects loose, prefixed and non-string versions", () => {
		for (const bad of ["1.4", "v1.4.0", "1.4.0.1", "", "latest", 1, null]) {
			expect(isValidVersion(bad)).toBe(false);
		}
	});

	it("accepts npm-style ranges", () => {
		for (const range of [
			"^1.3.4 || ^2.0.0",
			"*",
			"~1.2",
			">=1.0.0 <2.0.0",
			"1.2.3 - 2.3.4",
			"",
		]) {
			expect(isValidRange(range)).toBe(true);
		}
	});

	it("rejects invalid ranges", () => {
		for (const bad of ["not a range", "^^1", ">>1", 3, undefined]) {
			expect(isValidRange(bad)).toBe(false);
		}
	});

	it("checks a version against a range", () => {
		expect(satisfiesRange("1.5.0", "^1.3.4 || ^2.0.0")).toBe(true);
		expect(satisfiesRange("2.1.0", "^1.3.4 || ^2.0.0")).toBe(true);
		expect(satisfiesRange("1.2.0", "^1.3.4")).toBe(false);
		expect(satisfiesRange("3.0.0", "*")).toBe(true);
	});

	it("lets a pre-release satisfy only a range naming its major.minor.patch", () => {
		expect(satisfiesRange("1.4.0-beta.1", "^1.3.0")).toBe(false);
		expect(satisfiesRange("1.4.0-beta.2", "^1.4.0-beta.1")).toBe(true);
		expect(satisfiesRange("1.5.0-beta.2", "^1.4.0-beta.1")).toBe(false);
	});

	it("satisfies nothing with an invalid version or range", () => {
		expect(satisfiesRange("x", "*")).toBe(false);
		expect(satisfiesRange("1.0.0", "bad range")).toBe(false);
	});

	it("compares and bumps", () => {
		expect(compareVersions("1.2.0", "1.10.0")).toBe(-1);
		expect(compareVersions("2.0.0", "2.0.0")).toBe(0);
		expect(compareVersions("2.0.1", "2.0.0")).toBe(1);
		expect(bumpVersion("1.4.0", "minor")).toBe("1.5.0");
		expect(bumpVersion("1.4.0", "major")).toBe("2.0.0");
		expect(bumpVersion("1.4.0", "patch")).toBe("1.4.1");
		expect(() => bumpVersion("nope", "patch")).toThrow(TypeError);
	});
});
