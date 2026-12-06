import { describe, expect, expectTypeOf, it } from "vitest";
import { isPluginId, parsePluginId, type PluginId } from "./id.ts";

describe("plugin ids", () => {
	it("accepts <namespace>:<name> in lowercase, digits and hyphens", () => {
		for (const id of [
			"builtin:todos",
			"myorg:budget-report",
			"a1:b-2",
			"0:0",
		]) {
			expect(isPluginId(id)).toBe(true);
		}
	});

	it("rejects everything else", () => {
		for (const id of [
			"todos",
			"builtin:",
			":todos",
			"Builtin:todos",
			"builtin:to_dos",
			"-a:b",
			"a:-b",
			"a:b:c",
			"a: b",
			"",
			42,
			undefined,
		]) {
			expect(isPluginId(id)).toBe(false);
		}
	});

	it("splits an id and names the problem for an invalid one", () => {
		expect(parsePluginId("myorg:budget-report")).toEqual({
			namespace: "myorg",
			name: "budget-report",
		});
		expect(() => parsePluginId("Bad")).toThrow(/not a plugin id/);
	});

	it("narrows to the PluginId type", () => {
		const value: unknown = "builtin:todos";
		if (isPluginId(value)) {
			expectTypeOf(value).toEqualTypeOf<PluginId>();
		}
	});
});
