import * as v from "valibot";
import { describe, expect, it } from "vitest";
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import type { LintOptions } from "#lib/syntax/lint.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { editorDiagnostics } from "./lint.ts";

const todo: SyntaxContribution = {
	lang: "todo",
	bare: "markdown",
	body: "markdown",
	schema: v.object({
		status: v.optional(v.picklist(["open", "resolved"]), "open"),
	}),
};

const registry = createSyntaxRegistry([
	{ pluginId: "test:todos", contribution: todo },
]);

const options: LintOptions = {
	registry,
	context: {
		locale: "en",
		timeZone: "UTC",
		directory: [],
		attendees: [],
		earlierOccurrences: [],
		attachments: [],
	},
};

describe("editorDiagnostics", () => {
	it("tells the count of the problems it found", () => {
		const text = "```todo\n---\nstatus: nonsense\n---\n```\n";
		let counted = -1;
		const found = editorDiagnostics(text, options, (count) => {
			counted = count;
		});
		expect(found.length).toBeGreaterThan(0);
		expect(counted).toBe(found.length);
	});

	it("maps a diagnostic to a marker with its level written out and its rule as the source", () => {
		const text = "```todo\n---\nstatus: nonsense\n---\n```\n";
		const found = editorDiagnostics(text, options);
		for (const diagnostic of found) {
			expect(diagnostic.message).toMatch(/^(Info|Warning|Error|Critical): /);
			expect(["info", "warning", "error"]).toContain(diagnostic.severity);
			expect(diagnostic.source).toMatch(/^core\//);
			expect(diagnostic.from).toBeLessThanOrEqual(diagnostic.to);
			expect(diagnostic.to).toBeLessThanOrEqual(text.length);
		}
	});

	it("runs without a count callback", () => {
		expect(Array.isArray(editorDiagnostics("plain\n", options))).toBe(true);
	});
});
