import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { variables } from "./env.ts";

describe("APP_VERSION", () => {
	const schema = variables.APP_VERSION.schema;

	it("is optional", () => {
		expect(v.parse(schema, undefined)).toBeUndefined();
	});

	it("is trimmed", () => {
		expect(v.parse(schema, " 1.2.3\n")).toBe("1.2.3");
	});

	it("rejects an empty value", () => {
		expect(v.safeParse(schema, "  ").success).toBe(false);
	});
});
