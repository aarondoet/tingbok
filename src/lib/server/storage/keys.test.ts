import { describe, expect, it } from "vitest";
import { InvalidKeyError } from "./errors.ts";
import {
	assertValidKey,
	newObjectKey,
	newTemporaryKey,
	OBJECTS_PREFIX,
	TEMPORARY_PREFIX,
} from "./keys.ts";

describe("assertValidKey", () => {
	it.each([
		"files/0190f2d8-7c1a-7b2e-8f00-6a1b2c3d4e5f",
		"a",
		"a.b_c-d/e",
		".tmp/x",
		["a".repeat(128), "b".repeat(128), "c".repeat(128), "d".repeat(120)].join(
			"/",
		),
	])("accepts %s", (key) => {
		expect(() => assertValidKey(key)).not.toThrow();
	});

	it.each([
		["empty", ""],
		["too long", "x".repeat(513)],
		["absolute", "/etc/passwd"],
		["parent segment", "../secret"],
		["parent in the middle", "files/../../secret"],
		["current segment", "files/./x"],
		["bare dot", "."],
		["bare dot dot", ".."],
		["empty segment", "files//x"],
		["trailing slash", "files/"],
		["backslash", "files\\x"],
		["NUL byte", "files/x\u0000y"],
		["space", "files/a b"],
		["segment too long", `files/${"x".repeat(129)}`],
	])("rejects a key with %s", (_name, key) => {
		expect(() => assertValidKey(key)).toThrow(InvalidKeyError);
	});
});

describe("generated keys", () => {
	it("gives committed objects a key under the objects prefix", () => {
		const key = newObjectKey();
		expect(key.startsWith(`${OBJECTS_PREFIX}/`)).toBe(true);
		expect(() => assertValidKey(key)).not.toThrow();
		expect(newObjectKey()).not.toBe(key);
	});

	it("gives temporary files a key under the temporary prefix", () => {
		const key = newTemporaryKey();
		expect(key.startsWith(`${TEMPORARY_PREFIX}/`)).toBe(true);
		expect(() => assertValidKey(key)).not.toThrow();
	});
});
