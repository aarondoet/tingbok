import { describe, expect, it } from "vitest";
import { openSecret, SecretOpenError, sealSecret } from "./settings-secrets.ts";

const key = new Uint8Array(32).map((_, index) => index + 1);
const iv = new Uint8Array(12).fill(7);
const place = "builtin:mail|global||smtp.password";

describe("sealSecret and openSecret", () => {
	it("round-trips a value bound to its place", () => {
		const sealed = sealSecret(key, "hunter2", place, iv);
		expect(openSecret(key, sealed, place)).toBe("hunter2");
	});

	it("stores text in the v1 form with no plaintext in it", () => {
		const sealed = sealSecret(key, "hunter2", place, iv);
		expect(sealed.startsWith("v1:")).toBe(true);
		expect(sealed.split(":")).toHaveLength(4);
		expect(sealed).not.toContain("hunter2");
	});

	it("uses a fresh IV for every seal unless one is given", () => {
		expect(sealSecret(key, "x", place)).not.toBe(sealSecret(key, "x", place));
	});

	it("refuses a value moved to another place", () => {
		const sealed = sealSecret(key, "hunter2", place, iv);
		expect(() =>
			openSecret(key, sealed, "builtin:mail|user|u1|smtp.password"),
		).toThrow(SecretOpenError);
	});

	it("refuses a wrong key", () => {
		const sealed = sealSecret(key, "hunter2", place, iv);
		const other = new Uint8Array(32).fill(9);
		expect(() => openSecret(other, sealed, place)).toThrow(SecretOpenError);
	});

	it("refuses a tampered or malformed value", () => {
		const sealed = sealSecret(key, "hunter2", place, iv);
		const [version, ivPart, tag, body] = sealed.split(":") as [
			string,
			string,
			string,
			string,
		];
		const flipped = Buffer.from(body, "base64url");
		flipped[0] = flipped[0]! ^ 1;
		expect(() =>
			openSecret(
				key,
				`${version}:${ivPart}:${tag}:${flipped.toString("base64url")}`,
				place,
			),
		).toThrow(SecretOpenError);
		expect(() => openSecret(key, "v0:a:b:c", place)).toThrow(SecretOpenError);
		expect(() => openSecret(key, "v1:only-two", place)).toThrow(
			SecretOpenError,
		);
		expect(() => openSecret(key, "v1:AA:AA:AA", place)).toThrow(
			SecretOpenError,
		);
	});

	it("needs a 32-byte key", () => {
		expect(() => sealSecret(new Uint8Array(16), "x", place, iv)).toThrow(
			RangeError,
		);
		expect(() => openSecret(new Uint8Array(16), "v1:a:b:c", place)).toThrow(
			RangeError,
		);
	});
});
