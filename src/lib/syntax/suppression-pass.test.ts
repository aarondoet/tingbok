/*
 * The suppression pass: the three forms of a suppression matched with the diagnostics of a lint run,
 * one test per suppression rule, the reason rule for errors, the public version, and the properties
 * of the test strategy (a critical diagnostic is never suppressed, an unused suppression is always
 * reported, redaction removes internal suppressions, the result is deterministic).
 */
import type { Diagnostic, SyntaxContribution } from "@tingbok/plugin-sdk";
import * as fc from "fast-check";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { lintPublicVersion, redactInternal } from "./access.ts";
import { type LintContext, type LintOptions, lintRoot } from "./lint.ts";
import { parse } from "./parse.ts";
import { GOLDEN_EXPECTED, goldenSummary } from "./suppression-pass.golden.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";
import {
	applySuppressions,
	buildRuleIndex,
	type RuleDeclaration,
} from "./suppression-pass.ts";

/** A block type with a Markdown-less body, so a body is a diagnostic (`core/body-not-allowed`). */
const note = {
	lang: "note",
	bare: "yaml",
	body: "none",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

/** A raw-text block whose plugin rule flags every `TODO` of its body (fail closed positions). */
const rawtext = {
	lang: "rawtext",
	bare: "text",
	body: "text",
	schema: v.looseObject({}),
	lintRules: [{ id: "acme:text/todo", level: "warn", scope: "block" }],
	lintBody: (body: string) => {
		const at = body.indexOf("TODO");
		return at === -1
			? []
			: [
					{
						ruleId: "acme:text/todo",
						anchor: {
							startLine: 1,
							endLine: 1,
							offsets: { start: at, end: at + 4 },
						},
						message: { key: "acme_text_todo", inputs: {} },
					},
				];
	},
} satisfies SyntaxContribution;

/** A block type with a Markdown body, whose headings are scopes inside the block. */
const memo = {
	lang: "memo",
	bare: "yaml",
	body: "markdown",
	schema: v.looseObject({}),
} satisfies SyntaxContribution;

const registrations: Registration[] = [
	{ pluginId: "core", contribution: note },
	{ pluginId: "core", contribution: memo },
	{ pluginId: "acme:text", contribution: rawtext },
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

/** Lints a text with the core rules, the registered block types and the given bundled rules. */
function lint(text: string, extra: Partial<LintOptions> = {}): Diagnostic[] {
	return lintRoot(parse(text, registry.parseOptions) as never, text, {
		registry,
		context,
		...extra,
	});
}

/** The diagnostics of one rule ID. */
function ruled(diagnostics: readonly Diagnostic[], ruleId: string) {
	return diagnostics.filter((diagnostic) => diagnostic.ruleId === ruleId);
}

/** A diagnostic of a rule at an offset of a text, for the tests that call the pass directly. */
function at(
	text: string,
	ruleId: string,
	level: Diagnostic["level"],
	needle: string,
	length = needle.length,
): Diagnostic {
	const start = text.indexOf(needle);
	if (start === -1) {
		throw new Error(`"${needle}" is not in the text`);
	}
	const line = text.slice(0, start).split("\n").length;
	return {
		ruleId,
		level,
		anchor: {
			startLine: line,
			endLine: line,
			offsets: { start, end: start + length },
		},
		message: { key: "message", inputs: {} },
	};
}

/** Runs the pass alone over diagnostics that a text produced. */
function pass(
	text: string,
	diagnostics: Diagnostic[],
	rules: RuleDeclaration[] = [],
): Diagnostic[] {
	return applySuppressions(diagnostics, {
		document: parse(text, registry.parseOptions) as never,
		text,
		rules: buildRuleIndex([
			{ id: "acme:text/todo", level: "warn", aliases: ["acme:text/task"] },
			...rules,
		]),
	});
}

/** The lines of the diagnostics of a rule, sorted. */
function linesOf(diagnostics: readonly Diagnostic[], ruleId: string): number[] {
	return ruled(diagnostics, ruleId)
		.map((diagnostic) => diagnostic.anchor.startLine)
		.sort((a, b) => a - b);
}

const IMAGE = "![](a.png)";

describe("instance comments", () => {
	it("suppress the diagnostics whose anchor starts on their line, with the reason", () => {
		const text = `## One\n\n${IMAGE} <!-- lint-ignore core/image-alt reason="logo" -->\n\n${IMAGE}\n`;
		const found = ruled(lint(text), "core/image-alt");
		expect(found.map((d) => d.anchor.startLine)).toEqual([3, 5]);
		expect(found[0]?.suppression).toEqual({
			reason: "logo",
			scope: "instance",
		});
		expect(found[1]?.suppression).toBeUndefined();
	});

	it("reports a rule that matches nothing as unused, on its line", () => {
		const text = "## One\n\nplain text <!-- lint-ignore core/image-alt -->\n";
		expect(linesOf(lint(text), "core/unused-suppression")).toEqual([3]);
	});

	it("names several rules, and each unused one is reported", () => {
		const text = `## One\n\n${IMAGE} <!-- lint-ignore core/image-alt,core/date-missing -->\n`;
		const found = lint(text);
		expect(ruled(found, "core/image-alt")[0]?.suppression?.scope).toBe(
			"instance",
		);
		// The date rule is critical, so the comment cannot ignore it; the rule that matches nothing
		// here is the critical date rule, which is reported as unsuppressible.
		expect(ruled(found, "core/unsuppressible")).toHaveLength(1);
	});

	it("is not a suppression when it does not end a line with text", () => {
		const text = "## One\n\n<!-- lint-ignore core/image-alt -->\n\n";
		expect(ruled(lint(text), "core/malformed-suppression")).toHaveLength(1);
	});
});

describe("scope attributes", () => {
	it("cover the agenda item of a level-2 heading, including its sub-headings", () => {
		const text = `## One {lint-ignore=core/image-alt reason="logo"}\n\n${IMAGE}\n\n### Sub\n\n${IMAGE}\n\n## Two\n\n${IMAGE}\n`;
		const found = ruled(lint(text), "core/image-alt");
		expect(found.map((d) => d.suppression?.scope)).toEqual([
			"agenda-item",
			"agenda-item",
			undefined,
		]);
		expect(found[0]?.suppression?.reason).toBe("logo");
	});

	it("cover a lower heading up to the next heading of the same or a higher level", () => {
		const text = `## One\n\n### Sub {lint-ignore=core/image-alt}\n\n${IMAGE}\n\n#### Deeper\n\n${IMAGE}\n\n### Next\n\n${IMAGE}\n`;
		const found = ruled(lint(text), "core/image-alt");
		expect(found.map((d) => d.suppression?.scope)).toEqual([
			"node",
			"node",
			undefined,
		]);
	});

	it("cover a list item and its children", () => {
		const text = `- Photo ${IMAGE} {lint-ignore=core/image-alt}\n  - nested ${IMAGE}\n- other ${IMAGE}\n`;
		const found = ruled(lint(text), "core/image-alt");
		expect(found.map((d) => d.suppression?.scope)).toEqual([
			"node",
			"node",
			undefined,
		]);
	});

	it("are unused when they cover no diagnostic", () => {
		const text = "## One {lint-ignore=core/image-alt}\n\nplain\n";
		expect(linesOf(lint(text), "core/unused-suppression")).toEqual([1]);
	});
});

describe("block keys", () => {
	it("cover the whole block, including its raw body", () => {
		const text = [
			"```rawtext",
			"---",
			"lint-ignore:",
			"  - rule: acme:text/todo",
			"    reason: on purpose",
			"---",
			"TODO later",
			"```",
			"",
		].join("\n");
		const found = ruled(lint(text), "acme:text/todo");
		expect(found).toHaveLength(1);
		expect(found[0]?.suppression).toEqual({
			reason: "on purpose",
			scope: "block",
		});
	});

	it("do not reach a raw body through a heading scope", () => {
		const text = [
			"## One {lint-ignore=acme:text/todo reason=later}",
			"",
			"```rawtext",
			"TODO later",
			"```",
			"",
		].join("\n");
		const found = lint(text);
		expect(ruled(found, "acme:text/todo")[0]?.suppression).toBeUndefined();
		expect(linesOf(found, "core/unused-suppression")).toEqual([1]);
	});

	it("is malformed when its entries are not a list of rules", () => {
		const text = [
			"```note",
			"---",
			"lint-ignore: core/body-not-allowed",
			"---",
			"body",
			"```",
			"",
		].join("\n");
		expect(ruled(lint(text), "core/malformed-suppression")).toHaveLength(1);
	});
});

describe("errors need a reason", () => {
	const note = (key: string) =>
		[
			"```note",
			"---",
			"lint-ignore:",
			...key.split("\n"),
			"---",
			"body text",
			"```",
			"",
		].join("\n");

	it("suppress an error that has a reason", () => {
		const text = note(
			"  - rule: core/body-not-allowed\n    reason: legacy body",
		);
		const found = ruled(lint(text), "core/body-not-allowed");
		expect(found[0]?.suppression).toEqual({
			reason: "legacy body",
			scope: "block",
		});
	});

	it("keep an error without a reason and add a warning at the suppression", () => {
		const text = note("  - rule: core/body-not-allowed");
		const found = lint(text);
		const error = ruled(found, "core/body-not-allowed");
		expect(error[0]?.level).toBe("error");
		expect(error[0]?.suppression).toBeUndefined();
		const warning = ruled(found, "core/malformed-suppression");
		expect(warning).toHaveLength(1);
		expect(warning[0]?.message.key).toBe("diagnostic_suppression_needs_reason");
		expect(warning[0]?.anchor.startLine).toBe(3);
	});
});

describe("rule IDs", () => {
	it("reports a critical rule as unsuppressible and leaves its diagnostic unchanged", () => {
		const text = `${"![](https://example.com/a.png)"} <!-- lint-ignore core/external-image -->\n`;
		const found = lint(text);
		expect(ruled(found, "core/unsuppressible")).toHaveLength(1);
		expect(ruled(found, "core/external-image")[0]?.suppression).toBeUndefined();
	});

	it("reports an unknown rule, and the valid rules of the same comment still apply", () => {
		const text = `${IMAGE} <!-- lint-ignore core/image-alt,core/nope -->\n`;
		const found = lint(text);
		const unknown = ruled(found, "core/unknown-rule-id");
		expect(unknown).toHaveLength(1);
		expect(unknown[0]?.message.inputs).toEqual({ ruleId: "core/nope" });
		expect(ruled(found, "core/image-alt")[0]?.suppression?.scope).toBe(
			"instance",
		);
	});

	it("reports an instance part on a rule that is not dynamic as unknown", () => {
		const text = "text <!-- lint-ignore builtin:attendance/same-name:x -->\n";
		const found = lint(text, {
			bundledRules: [{ id: "builtin:attendance/same-name", level: "warn" }],
		});
		expect(ruled(found, "core/unknown-rule-id")).toHaveLength(1);
	});

	it("treats a rule of a disabled bundled plugin as known: its suppression is only unused", () => {
		const text = "text <!-- lint-ignore builtin:attendance/same-name -->\n";
		const found = lint(text, {
			bundledRules: [{ id: "builtin:attendance/same-name", level: "warn" }],
		});
		expect(ruled(found, "core/unknown-rule-id")).toHaveLength(0);
		expect(linesOf(found, "core/unused-suppression")).toEqual([1]);
	});

	it("accepts an instance part of a dynamic rule, which then matches nothing", () => {
		const text = "text <!-- lint-ignore acme:style/phrase:asap -->\n";
		const found = lint(text, {
			bundledRules: [
				{ id: "acme:style/phrase", level: "warn", instances: "dynamic" },
			],
		});
		expect(ruled(found, "core/unknown-rule-id")).toHaveLength(0);
		expect(linesOf(found, "core/unused-suppression")).toEqual([1]);
	});

	it("reports a malformed suppression at its line", () => {
		const text = "text <!-- lint-ignore -->\n";
		const found = ruled(lint(text), "core/malformed-suppression");
		expect(found.map((d) => d.anchor.startLine)).toEqual([1]);
	});
});

describe("the pass on given diagnostics", () => {
	const text = [
		"## One",
		"",
		"word <!-- lint-ignore acme:text/task -->",
		"",
		"## Two {lint-ignore=acme:text/todo reason=later}",
		"",
		"more",
		"",
	].join("\n");

	it("keeps the first declaration of a name", () => {
		const rules = buildRuleIndex([
			{ id: "acme:text/todo", level: "warn" },
			{ id: "acme:text/todo", level: "info" },
		]);
		expect(rules.get("acme:text/todo")?.level).toBe("warn");
	});

	it("records the innermost of several effective heading scopes", () => {
		const nested = [
			'## One {lint-ignore=acme:text/todo reason="outer"}',
			"",
			'### Inner {lint-ignore=acme:text/todo reason="inner"}',
			"",
			"word",
			"",
		].join("\n");
		const found = pass(nested, [at(nested, "acme:text/todo", "warn", "word")]);
		expect(found[0]?.suppression).toEqual({ reason: "inner", scope: "node" });
	});

	it("prefers an instance comment to a heading scope, and the first of two equal comments", () => {
		const line =
			'## One {lint-ignore=acme:text/todo reason="scope"}\n\nword <!-- lint-ignore acme:text/todo reason="line" --> <!-- lint-ignore acme:text/task reason="second" -->\n';
		const found = pass(line, [at(line, "acme:text/todo", "warn", "word")]);
		expect(found[0]?.suppression).toEqual({
			reason: "line",
			scope: "instance",
		});
	});

	it("prefers a heading scope inside a block to the block key around it", () => {
		const block = [
			"```memo",
			"---",
			"lint-ignore:",
			"  - rule: acme:text/todo",
			"    reason: whole block",
			"---",
			'### Inner {lint-ignore=acme:text/todo reason="inner"}',
			"",
			"word",
			"```",
			"",
		].join("\n");
		const found = pass(block, [at(block, "acme:text/todo", "warn", "word")]);
		expect(found[0]?.suppression).toEqual({ reason: "inner", scope: "node" });
	});

	it("matches an alias of a rule to its canonical ID", () => {
		const found = pass(text, [at(text, "acme:text/todo", "warn", "word")]);
		expect(found[0]?.suppression?.scope).toBe("instance");
	});

	it("records the scope of the most specific effective suppression", () => {
		const found = pass(text, [at(text, "acme:text/todo", "warn", "more")]);
		expect(found[0]?.suppression).toEqual({
			reason: "later",
			scope: "agenda-item",
		});
	});

	it("never suppresses a critical diagnostic, and reports the suppressions that match nothing", () => {
		const found = pass(text, [at(text, "acme:text/todo", "critical", "more")]);
		expect(found[0]?.suppression).toBeUndefined();
		// Both suppressions name the critical rule's ID and match nothing, so both are unused.
		expect(ruled(found, "core/unused-suppression")).toHaveLength(2);
	});

	it("suppresses an error through a claim with a reason, whatever another claim lacks", () => {
		const reasoned =
			'## One\n\nword <!-- lint-ignore acme:text/task --> <!-- lint-ignore acme:text/todo reason="ok" -->\n';
		const found = pass(reasoned, [
			at(reasoned, "acme:text/todo", "error", "word"),
		]);
		expect(found[0]?.suppression).toEqual({ reason: "ok", scope: "instance" });
		expect(ruled(found, "core/malformed-suppression")).toHaveLength(1);
	});

	it("returns the input when the text holds no suppression", () => {
		const plain = "## One\n\nmore\n";
		const diagnostics = [at(plain, "acme:text/todo", "warn", "more")];
		expect(pass(plain, diagnostics)).toBe(diagnostics);
	});

	it("keeps an error whose only suppression lacks a reason, and reports that reason", () => {
		const errorText = "## One\n\nword <!-- lint-ignore acme:text/task -->\n";
		const found = pass(errorText, [
			at(errorText, "acme:text/todo", "error", "word"),
		]);
		expect(ruled(found, "core/malformed-suppression")).toHaveLength(1);
		expect(found[0]?.suppression).toBeUndefined();
	});
});

describe("the public version", () => {
	const internal = [
		"## Public",
		"",
		`${IMAGE} <!-- lint-ignore core/image-alt -->`,
		"",
		'## Secret {internal title="Negotiation"}',
		"",
		`${IMAGE} <!-- lint-ignore core/nope -->`,
		"",
	].join("\n");

	it("removes the suppressions inside an internal scope with the scope", () => {
		const publicText = redactInternal(internal);
		expect(publicText).not.toContain("core/nope");
		expect(publicText).toContain("lint-ignore core/image-alt");
	});

	it("lints the public version, so an unknown rule inside an internal part is not reported", () => {
		const found = lintPublicVersion(internal, {
			registry,
			context,
		});
		expect(ruled(found, "core/unknown-rule-id")).toHaveLength(0);
		// The public image is still checked and suppressed; the hidden one is not in the public text.
		const alt = ruled(found, "core/image-alt");
		expect(alt).toHaveLength(1);
		expect(alt[0]?.suppression?.scope).toBe("instance");
	});

	it("reports the anchors of the public text", () => {
		const publicText = redactInternal(internal);
		const found = lintPublicVersion(internal, { registry, context });
		for (const diagnostic of found) {
			const line = publicText.split("\n")[diagnostic.anchor.startLine - 1];
			expect(line).toBeDefined();
		}
	});
});

describe("golden result", () => {
	it("gives the summary that the browser project checks too", () => {
		expect(goldenSummary()).toEqual(GOLDEN_EXPECTED);
	});
});

describe("properties", () => {
	const FRAGMENTS = [
		`${IMAGE} <!-- lint-ignore core/image-alt -->`,
		`${IMAGE} <!-- lint-ignore core/external-image -->`,
		"![](https://example.com/a.png)",
		"## H {lint-ignore=core/image-alt,core/external-image}",
		'- item {lint-ignore=core/external-image reason="r"}',
		"<!-- lint-ignore core/image-alt -->",
		"text",
		"",
		"## S {internal}",
		`${IMAGE} <!-- lint-ignore core/unknown-id -->`,
		"```note\n---\nlint-ignore:\n  - rule: core/external-image\n---\nbody\n```",
	];

	it("never suppresses a critical diagnostic", async () => {
		await fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...FRAGMENTS), { maxLength: 12 }),
				(parts) => {
					const found = lint(parts.join("\n"));
					for (const diagnostic of found) {
						if (diagnostic.level === "critical") {
							expect(diagnostic.suppression).toBeUndefined();
						}
					}
				},
			),
		);
	});

	it("reports every unused instance comment, and only those", async () => {
		const lines = ["plain <!-- lint-ignore core/image-alt -->", IMAGE, "text"];
		await fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...lines), { minLength: 1, maxLength: 10 }),
				(parts) => {
					const text = parts.join("\n");
					const expected = parts
						.map((part, index) => (part === lines[0] ? index + 1 : undefined))
						.filter((line): line is number => line !== undefined);
					expect(linesOf(lint(text), "core/unused-suppression")).toEqual(
						expected,
					);
				},
			),
		);
	});

	it("keeps internal markers out of the public version and its diagnostics", async () => {
		const secret = fc
			.string({ minLength: 1, maxLength: 8 })
			.map((s) => `S${s.replace(/\W/g, "")}X`);
		await fc.assert(
			fc.property(secret, (marker) => {
				const text = [
					"## Public",
					"",
					IMAGE,
					"",
					`## Hidden {internal title="t"}`,
					"",
					`${marker} ${IMAGE} <!-- lint-ignore core/image-alt -->`,
					"",
				].join("\n");
				const publicText = redactInternal(text);
				expect(publicText).not.toContain(marker);
				const found = lintPublicVersion(text, { registry, context });
				expect(JSON.stringify(found)).not.toContain(marker);
			}),
		);
	});

	it("gives the same result when linted twice", async () => {
		await fc.assert(
			fc.property(
				fc.array(fc.constantFrom(...FRAGMENTS), { maxLength: 10 }),
				(parts) => {
					const text = parts.join("\n");
					expect(lint(text)).toEqual(lint(text));
				},
			),
		);
	});
});
