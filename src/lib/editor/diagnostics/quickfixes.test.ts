import * as Y from "@y/y";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import type { LintOptions } from "#lib/syntax/lint.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { createSessionUndo } from "../undo.ts";
import { diagnosticItems } from "./items.ts";
import { createQuickFixes, fixOutcomeMessage } from "./quickfixes.ts";

useLocale("en");

const registry = createSyntaxRegistry([
	{
		pluginId: "test:motions",
		contribution: {
			lang: "motion",
			bare: "yaml",
			body: "markdown",
			schema: v.object({ title: v.optional(v.string()) }),
		},
	},
]);
const lint: LintOptions = {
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
const quickFixes = createQuickFixes({
	registry,
	lint,
	rules: {
		protocol: {
			id: "p",
			date: Temporal.PlainDate.from("2026-01-01"),
			status: "in-progress",
		},
		type: { id: "t", shortName: "T" },
		settings: {},
	},
	now: () => Temporal.Instant.from("2026-12-11T10:00:00Z"),
});
const TEXT = "---\ndate: 2026-01-01\n---\n\n```motoin\ntitle: Budget\n```\n";

describe("quick fixes in the editors", () => {
	it("says what a relative reminder offset stands for", () => {
		expect(quickFixes.explicitReminder("+10h")).toBe("2026-12-11 20:00");
		expect(quickFixes.explicitReminder("2026-12-11")).toBeUndefined();
	});

	it("lists the fixes of a diagnostic with their labels, and none without quick fixes", () => {
		const [item] = diagnosticItems(TEXT, lint, quickFixes);
		expect(item?.fixes).toEqual([
			{ id: "replace:motion", label: "Replace with motion" },
		]);
		expect(diagnosticItems(TEXT, lint)[0]?.fixes).toEqual([]);
		expect(quickFixes.fixesOf([], TEXT)).toEqual([]);
	});

	it("applies a fix as one undo step", () => {
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, TEXT);
		const origin = {};
		const undoManager = createSessionUndo(ytext, {});
		const [item] = diagnosticItems(TEXT, lint, quickFixes);
		const status = quickFixes.apply(
			{ ytext, registry, origin, undoManager },
			item!.diagnostic,
			"replace:motion",
		);
		expect(status).toBe("applied");
		expect(ytext.toString()).toContain("```motion\n");
		undoManager.undo();
		expect(ytext.toString()).toBe(TEXT);
	});

	it("applies nothing when the problem has changed", () => {
		const doc = new Y.Doc();
		const ytext = doc.get("source");
		ytext.insert(0, TEXT);
		const [item] = diagnosticItems(TEXT, lint, quickFixes);
		expect(
			quickFixes.apply(
				{ ytext, registry, origin: {} },
				item!.diagnostic,
				"replace:nothing",
			),
		).toBe("changed");
		expect(ytext.toString()).toBe(TEXT);
	});

	it("tells what happened", () => {
		expect(fixOutcomeMessage("applied", "Replace with motion")).toBe(
			"Fixed: Replace with motion",
		);
		expect(fixOutcomeMessage("changed", "x")).toContain("has changed");
		expect(fixOutcomeMessage("failed", "x")).toContain("refused");
	});
});

describe("quick fixes of the motion rules", () => {
	it("take the categories from the lint context", () => {
		const options: LintOptions = {
			...lint,
			context: {
				...lint.context,
				motions: {
					categories: [
						{
							key: "simple",
							majorityPlaceholder: false,
							present: false,
							members: false,
						},
					],
					type: { majorityPlaceholder: false, proposerGroup: false },
					available: { present: false, members: false },
					inheritedCategories: {},
				},
			},
		};
		const fixes = createQuickFixes({
			registry,
			lint: options,
			rules: {
				protocol: {
					id: "p",
					date: Temporal.PlainDate.from("2026-01-01"),
					status: "in-progress",
				},
				type: { id: "t", shortName: "T" },
				settings: {},
			},
			now: () => Temporal.Instant.from("2026-12-11T10:00:00Z"),
		});
		const text = "```motion\ncategory: simpel\n```\n";
		const found = diagnosticItems(text, options, fixes).flatMap(
			(item) => item.fixes,
		);
		expect(found).toContainEqual(
			expect.objectContaining({ id: "replace:simple" }),
		);
	});
});
