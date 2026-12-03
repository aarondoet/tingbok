import { describe, expect, it } from "vitest";
import { Secret } from "../config/secret.ts";
import { isSecretField, REDACTED, redact } from "./redact.ts";

describe("isSecretField", () => {
	it.each([
		"password",
		"accessToken",
		"refresh_token",
		"client-secret",
		"apiKey",
		"apikey",
		"Authorization",
		"sessionCookie",
		"credentials",
		"passphrase",
		"passwd",
		"privateKey",
	])("treats %s as confidential", (name) => {
		expect(isSecretField(name)).toBe(true);
	});

	it.each([
		"name",
		"keptSessionId",
		"endedSessionIds",
		"typeId",
		"monkey",
		"tokens2x",
	])("leaves %s alone", (name) => {
		expect(isSecretField(name)).toBe(false);
	});
});

describe("redact", () => {
	it("replaces confidential fields and Secrets at any depth", () => {
		expect(
			redact({
				name: "Calendar",
				password: "hunter2",
				nested: { clientSecret: { value: "x" }, url: "https://example.org" },
				list: [{ token: "t" }, new Secret("s"), 3],
				key: null,
				wrapped: new Secret("w"),
			}),
		).toEqual({
			name: "Calendar",
			password: REDACTED,
			nested: { clientSecret: REDACTED, url: "https://example.org" },
			list: [{ token: REDACTED }, REDACTED, 3],
			key: REDACTED,
			wrapped: REDACTED,
		});
	});

	it("keeps primitives, null and objects other than plain ones", () => {
		const date = { toJSON: () => "x" };
		const instance = new (class Value {
			token = "kept as is";
		})();
		expect(redact("text")).toBe("text");
		expect(redact(null)).toBeNull();
		expect(redact(Object.assign(Object.create(null), { secret: 1 }))).toEqual({
			secret: REDACTED,
		});
		expect(redact({ date }).date).toEqual(date);
		expect(redact(instance)).toBe(instance);
	});
});
