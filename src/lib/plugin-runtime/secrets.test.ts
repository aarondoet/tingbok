import { describe, expect, it } from "vitest";
import { SecretOpenError } from "./settings-secrets.ts";
import { pluginSecrets } from "./secrets.ts";

const key = new Uint8Array(32).fill(9);

describe("a plugin's sealed values", () => {
	it("opens a value in the place it was sealed for", () => {
		const secrets = pluginSecrets("builtin:calendar", key);
		const sealed = secrets.seal("hunter2", "account:a1");
		expect(sealed).not.toContain("hunter2");
		expect(secrets.open(sealed, "account:a1")).toBe("hunter2");
	});

	it("refuses a value opened in another scope or by another plugin", () => {
		const secrets = pluginSecrets("builtin:calendar", key);
		const sealed = secrets.seal("hunter2", "account:a1");
		expect(() => secrets.open(sealed, "account:a2")).toThrow(SecretOpenError);
		expect(() =>
			pluginSecrets("builtin:printer", key).open(sealed, "account:a1"),
		).toThrow(SecretOpenError);
	});

	it("refuses a value sealed with another key", () => {
		const sealed = pluginSecrets("builtin:calendar", key).seal("x", "a");
		const other = pluginSecrets("builtin:calendar", new Uint8Array(32).fill(1));
		expect(() => other.open(sealed, "a")).toThrow(SecretOpenError);
	});
});
