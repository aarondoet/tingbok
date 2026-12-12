import { describe, expect, it } from "vitest";
import { handleBaseOf, handleCandidates, isHandle, slug } from "./handles.ts";

describe("isHandle", () => {
	it("accepts the handle form and nothing else", () => {
		for (const good of ["a", "jane", "j.doe", "a-b_c", "x1", "a".repeat(32)]) {
			expect(isHandle(good)).toBe(true);
		}
		for (const bad of [
			"",
			"-a",
			"a-",
			"A",
			"a b",
			"a@b",
			"a".repeat(33),
			".a",
		]) {
			expect(isHandle(bad)).toBe(false);
		}
	});
});

describe("slug", () => {
	it("lower-cases, drops accents and replaces other characters with hyphens", () => {
		expect(slug("Jörg Müller")).toBe("jorg-muller");
		expect(slug("  --Jane  Doe!! ")).toBe("jane-doe");
	});

	it("falls back to user and cuts to the length, leaving room for a suffix", () => {
		expect(slug("!!!")).toBe("user");
		expect(slug("a".repeat(50))).toHaveLength(32);
		expect(slug("a".repeat(50), 3)).toHaveLength(29);
		expect(isHandle(slug("ab" + "-".repeat(40) + "cd", 2))).toBe(true);
	});
});

describe("handleBaseOf", () => {
	it("prefers the username and falls back to the part of the email before the at sign", () => {
		expect(handleBaseOf({ username: " jane ", email: "x@y.z" })).toBe("jane");
		expect(handleBaseOf({ email: "max.m@example.org" })).toBe("max.m");
		expect(handleBaseOf({ username: "", email: "max@example.org" })).toBe(
			"max",
		);
		expect(handleBaseOf({ email: "@example.org" })).toBe("");
	});
});

describe("handleCandidates", () => {
	it("yields the base, then numbered variants that stay within the length", () => {
		const first = [...handleCandidates("jane", 4)];
		expect(first).toEqual(["jane", "jane-2", "jane-3", "jane-4"]);
		const long = [...handleCandidates("a".repeat(40), 3)];
		expect(long.every((handle) => isHandle(handle))).toBe(true);
		expect(long[1]).toHaveLength(32);
	});
});
