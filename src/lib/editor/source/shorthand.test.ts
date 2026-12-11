import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { expandLine, shorthandNameOf } from "./shorthand.ts";

const todo: SyntaxContribution = {
	lang: "todo",
	bare: "markdown",
	body: "markdown",
	schema: v.object({
		status: v.optional(v.picklist(["open", "resolved"]), "open"),
		assignees: v.optional(v.array(v.string())),
	}),
	abbreviation: { mention: "assignees", form: "taskline" },
};

const registry = createSyntaxRegistry([
	{ pluginId: "test:todos", contribution: todo },
]);
const context = {
	locale: "en",
	timeZone: "UTC",
	now: Temporal.Instant.from("2026-12-11T09:00:00Z"),
};

describe("shorthandNameOf", () => {
	it("is the first word of a line that names a shorthand type", () => {
		expect(shorthandNameOf("todo Send minutes", registry)).toBe("todo");
	});

	it("drops the waiting mark of the name", () => {
		expect(shorthandNameOf("todo? Get printer quote", registry)).toBe("todo");
	});

	it("reads the name up to a colon", () => {
		expect(shorthandNameOf("todo: Send minutes", registry)).toBe("todo");
	});

	it("is undefined for a type with no shorthand, an unknown word, or no word", () => {
		expect(shorthandNameOf("list of things", registry)).toBeUndefined();
		expect(shorthandNameOf("motion accepted", registry)).toBeUndefined();
		expect(shorthandNameOf("", registry)).toBeUndefined();
		expect(shorthandNameOf("  todo indented", registry)).toBeUndefined();
	});
});

describe("expandLine", () => {
	it("is undefined for a line that is not shorthand", () => {
		expect(expandLine("plain prose", registry, context)).toBeUndefined();
	});

	it("expands a shorthand line to its canonical text", () => {
		const result = expandLine("todo Send minutes @anna", registry, context);
		expect(result?.ok).toBe(true);
		if (result?.ok) {
			expect(result.text).toContain("Send minutes");
			expect(result.text).toContain("anna");
		}
	});

	it("reports the reason of a shorthand line that cannot expand", () => {
		const result = expandLine("todo? status:nonsense", registry, context);
		expect(result?.ok).toBe(false);
		if (result && !result.ok) {
			expect(result.reason.key).toEqual(expect.any(String));
		}
	});
});
