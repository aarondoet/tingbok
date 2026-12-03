import { describe, expect, it } from "vitest";
import { protocolRef, typeRef } from "../../../../tests/helpers/permissions.ts";
import { filterAllows } from "./filter.ts";

describe("filterAllows", () => {
	it("admits what each kind of filter covers", () => {
		const types = { kind: "types", typeIds: ["t"] } as const;
		const published = { kind: "published", typeIds: ["t"] } as const;
		expect(filterAllows({ kind: "all" }, typeRef("x"))).toBe(true);
		expect(filterAllows({ kind: "none" }, typeRef("t"))).toBe(false);
		expect(filterAllows(types, typeRef("t"))).toBe(true);
		expect(filterAllows(types, protocolRef("t"))).toBe(true);
		expect(filterAllows(types, protocolRef("x"))).toBe(false);
		expect(filterAllows(published, protocolRef("t", true))).toBe(true);
		expect(filterAllows(published, protocolRef("t"))).toBe(false);
		expect(filterAllows(published, protocolRef("x", true))).toBe(false);
		expect(filterAllows(published, typeRef("t"))).toBe(false);
	});
});
