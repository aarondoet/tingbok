/*
 * The golden lint result of the suppression pass. The node test and the browser test both run the
 * same lint of the same text and compare it with the same expected summary, so the two projects
 * prove that the pure pass gives identical results.
 */
import type { SyntaxContribution } from "@tingbok/plugin-sdk";
import type { Root } from "mdast";
import * as v from "valibot";
import { type LintContext, lintRoot } from "./lint.ts";
import { parse } from "./parse.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";

/** A block type with no body, so a Markdown body is a diagnostic (`core/body-not-allowed`, an error). */
const note = {
	lang: "note",
	bare: "yaml",
	body: "none",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

const registrations: Registration[] = [
	{ pluginId: "core", contribution: note },
];

const registry = createSyntaxRegistry(registrations);

const context: LintContext = {
	locale: "en",
	timeZone: "UTC",
	directory: [],
	attendees: [],
	earlierOccurrences: [],
	attachments: [{ name: "a.png", access: "public", mime: "image/png" }],
};

/** A text with every form of suppression, and every case the pass reports. */
export const GOLDEN_TEXT = [
	'## One {lint-ignore=core/image-alt reason="logo"}',
	"",
	"![](a.png)",
	"",
	"## Two",
	"",
	'![](a.png) <!-- lint-ignore core/image-alt reason="again" -->',
	"",
	"word <!-- lint-ignore core/nope -->",
	"",
	"plain <!-- lint-ignore core/unknown-id -->",
	"",
	"text <!-- lint-ignore -->",
	"",
	"## Three",
	"",
	"![](https://example.com/a.png) <!-- lint-ignore core/external-image -->",
	"",
	"```note",
	"---",
	"lint-ignore:",
	"  - rule: core/body-not-allowed",
	"---",
	"body",
	"```",
	"",
].join("\n");

/**
 * The lint of the golden text, one entry per diagnostic in order: rule, level, start line, the
 * suppression's scope and reason (null when none), and the message key.
 */
export function goldenSummary(): unknown[][] {
	const found = lintRoot(
		parse(GOLDEN_TEXT, registry.parseOptions) as Root,
		GOLDEN_TEXT,
		{ registry, context },
	);
	return found.map((diagnostic) => [
		diagnostic.ruleId,
		diagnostic.level,
		diagnostic.anchor.startLine,
		diagnostic.suppression?.scope ?? null,
		diagnostic.suppression?.reason ?? null,
		diagnostic.message.key,
	]);
}

/** The expected summary of the golden text (the same in every test project). */
export const GOLDEN_EXPECTED: unknown[][] = [
	["core/date-missing", "critical", 1, null, null, "diagnostic_date_missing"],
	["core/image-alt", "warn", 3, "agenda-item", "logo", "diagnostic_image_alt"],
	["core/image-alt", "warn", 7, "instance", "again", "diagnostic_image_alt"],
	["core/unknown-rule-id", "warn", 9, null, null, "diagnostic_unknown_rule_id"],
	[
		"core/unused-suppression",
		"info",
		11,
		null,
		null,
		"diagnostic_unused_suppression",
	],
	[
		"core/malformed-suppression",
		"warn",
		13,
		null,
		null,
		"diagnostic_malformed_suppression",
	],
	[
		"core/external-image",
		"critical",
		17,
		null,
		null,
		"diagnostic_external_image",
	],
	["core/image-alt", "warn", 17, null, null, "diagnostic_image_alt"],
	["core/unsuppressible", "warn", 17, null, null, "diagnostic_unsuppressible"],
	[
		"core/body-not-allowed",
		"error",
		19,
		null,
		null,
		"diagnostic_body_not_allowed",
	],
	[
		"core/malformed-suppression",
		"warn",
		21,
		null,
		null,
		"diagnostic_suppression_needs_reason",
	],
];
