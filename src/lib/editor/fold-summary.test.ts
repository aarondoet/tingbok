import { describe, expect, it } from "vitest";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { labelsOf } from "./fold-summary.ts";

describe("the labels of the block types in a summary", () => {
	it("names a block type that the registry does not know by its name", () => {
		const labelOf = labelsOf(createSyntaxRegistry([]));
		expect(labelOf("todo")).toBe("todo");
	});
});
