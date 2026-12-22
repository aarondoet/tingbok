import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { pluginVariables, variables } from "./env.ts";

const parse = (name: keyof typeof variables, value: string | undefined) =>
	v.safeParse(variables[name].schema as v.GenericSchema, value);

describe("environment variable schemas", () => {
	it("treat unset and empty values as not set", () => {
		for (const name of [
			"APP_VERSION",
			"PUBLIC_URL",
			"DB_NAME",
			"DB_PASSWORD",
			"DB_BUS_PORT",
		] as const) {
			expect(parse(name, undefined).output).toBeUndefined();
			expect(parse(name, "  ").output).toBeUndefined();
		}
	});

	it("trim plain values but never secrets", () => {
		expect(parse("APP_VERSION", " 1.2.3\n").output).toBe("1.2.3");
		expect(parse("DB_PASSWORD", " pw ").output).toBe(" pw ");
	});

	it("apply the defaults", () => {
		expect(parse("DB_HOST", undefined).output).toBe("localhost");
		expect(parse("DB_PORT", "").output).toBe(5432);
		expect(parse("DB_SSL", undefined).output).toBe("off");
		expect(parse("SECRETS_DIR", undefined).output).toBe("/run/secrets");
	});

	it("reduce PUBLIC_URL to its origin and reject anything else", () => {
		expect(parse("PUBLIC_URL", "https://tingbok.example.org/").output).toBe(
			"https://tingbok.example.org",
		);
		expect(parse("PUBLIC_URL", "http://localhost:5173").output).toBe(
			"http://localhost:5173",
		);
		for (const value of [
			"tingbok.example.org",
			"ftp://example.org",
			"https://example.org/app",
			"https://example.org/?a",
			"https://example.org/#x",
		]) {
			expect(parse("PUBLIC_URL", value).success).toBe(false);
		}
	});

	it("accept ports from 1 to 65535", () => {
		expect(parse("DB_PORT", "6432").output).toBe(6432);
		for (const value of ["0", "65536", "54x", "-1"])
			expect(parse("DB_PORT", value).success).toBe(false);
	});

	it("accept exactly the three DB_SSL modes", () => {
		for (const mode of ["verify", "no-verify", "off"])
			expect(parse("DB_SSL", mode).output).toBe(mode);
		expect(parse("DB_SSL", "require").issues?.[0]?.message).toBe(
			"DB_SSL must be one of verify, no-verify, off",
		);
	});
});

describe("plugin environment variables", () => {
	it("declare an allow-list with its own schema, and a secret with its _FILE form", () => {
		const declared = pluginVariables([
			{
				plugin: "myorg:budget",
				name: "MYORG_ALLOW_PRIVATE",
				kind: "outbound",
				secret: false,
			},
			{
				plugin: "myorg:budget",
				name: "MYORG_TOKEN",
				kind: "text",
				secret: true,
			},
			{
				plugin: "myorg:budget",
				name: "MYORG_LABEL",
				kind: "text",
				secret: false,
			},
		]);
		expect(Object.keys(declared)).toEqual([
			"MYORG_ALLOW_PRIVATE",
			"MYORG_TOKEN",
			"MYORG_TOKEN_FILE",
			"MYORG_LABEL",
		]);
		expect(
			v.safeParse(declared.MYORG_ALLOW_PRIVATE!.schema, "host/path").success,
		).toBe(false);
		expect(v.safeParse(declared.MYORG_TOKEN!.schema, " token ").output).toBe(
			" token ",
		);
		expect(v.safeParse(declared.MYORG_LABEL!.schema, " x ").output).toBe("x");
	});

	it("refuse a name the host already reads", () => {
		expect(() =>
			pluginVariables([
				{
					plugin: "myorg:budget",
					name: "PUBLIC_URL",
					kind: "text",
					secret: false,
				},
			]),
		).toThrow("myorg:budget declares PUBLIC_URL, which is already declared");
	});

	it("refuse a name that another plugin declared before", () => {
		expect(() =>
			pluginVariables([
				{ plugin: "myorg:a", name: "MYORG_X", kind: "text", secret: false },
				{ plugin: "myorg:b", name: "MYORG_X", kind: "text", secret: false },
			]),
		).toThrow("myorg:b declares MYORG_X, which is already declared");
	});
});
