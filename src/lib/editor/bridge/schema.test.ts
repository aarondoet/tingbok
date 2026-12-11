import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	CORE_REGISTRY,
	coreSchema,
	langOf,
	typeNodeName,
	visualSchemaFor,
} from "./schema.ts";

describe("visualSchemaFor", () => {
	const registry = createSyntaxRegistry([
		{
			pluginId: "test:todos",
			contribution: {
				lang: "todo",
				bare: "markdown",
				body: "markdown",
				schema: v.object({}),
			},
		},
		{
			pluginId: "test:inline",
			contribution: {
				bare: "markdown",
				body: "markdown",
				schema: v.object({}),
			},
		},
	]);

	it("adds one node per registered block type and core's internal fence, and keeps the built schema", () => {
		const built = visualSchemaFor(registry);
		expect(visualSchemaFor(registry)).toBe(built);
		expect(built.schema.nodes[typeNodeName("todo")]).toBeDefined();
		expect(built.schema.nodes[typeNodeName("internal")]).toBeDefined();
		expect(built.schema.nodes.rawBlock).toBeDefined();
	});

	it("renders a block type's node as a preformatted block that names its type", () => {
		const node = visualSchemaFor(registry).schema.nodes[typeNodeName("todo")];
		const created = node?.create();
		expect(created?.type.spec.toDOM?.(created)).toEqual([
			"pre",
			{ "data-block-type": "todo" },
			0,
		]);
	});

	it("gives core alone the core node types, with no block type nodes", () => {
		expect(coreSchema).toBe(visualSchemaFor(CORE_REGISTRY).schema);
		expect(coreSchema.nodes[typeNodeName("todo")]).toBeUndefined();
		expect(coreSchema.nodes[typeNodeName("internal")]).toBeDefined();
	});

	it("reads the block type of a node name, and nothing from the other names", () => {
		expect(langOf(typeNodeName("todo"))).toBe("todo");
		expect(langOf("paragraph")).toBeUndefined();
	});
});
