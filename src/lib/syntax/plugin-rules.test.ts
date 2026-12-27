/*
 * Plugin lint rules as the engine runs them: the scope they run in, the context they read, the
 * diagnostics they may return, and what happens when they are at fault.
 */
import type {
	Diagnostic,
	LintRuleDef,
	PluginDiagnostic,
	ProtocolTree,
} from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { type PluginRunInput, runPluginRules } from "./plugin-rules.ts";

const text = "# Title\n\nSome body text.\n";
const tree = { type: "root", children: [] } as unknown as ProtocolTree;

const rules = {
	protocol: {
		id: "protocol-1",
		date: Temporal.PlainDate.from("2026-12-09"),
		status: "draft" as const,
	},
	type: { id: "board", shortName: "Board" },
	settings: { "acme:style": { phrase: "asap" }, "other:plugin": { x: 1 } },
};

/** A diagnostic of a rule at the whole text. */
function found(ruleId: string, start = 0, end = 1): PluginDiagnostic {
	return {
		ruleId,
		anchor: {
			startLine: 1,
			endLine: 1,
			offsets: { start, end },
		},
		message: { key: "acme_style_message", inputs: {} },
	};
}

/** The rules of the plugin `acme:style`, run in the given scope over the test text. */
function run(
	lintRules: LintRuleDef[],
	scope: PluginRunInput["scope"] = "document",
	extra: Partial<PluginRunInput> = {},
): Diagnostic[] {
	return runPluginRules({
		registrations: [{ pluginId: "acme:style", contribution: { lintRules } }],
		scope,
		tree,
		text,
		span: { start: 0, end: text.length },
		locale: "en",
		timeZone: "UTC",
		rules,
		directory: [],
		data: {},
		...extra,
	});
}

/** The one crash the host reports for a rule. */
function crashOf(ruleId: string): Diagnostic {
	return {
		ruleId: "core/lint-crashed",
		level: "critical",
		anchor: {
			startLine: 1,
			endLine: 4,
			offsets: { start: 0, end: text.length },
		},
		message: {
			key: "diagnostic_lint_crashed",
			inputs: { plugin: "acme:style", check: ruleId },
		},
	};
}

describe("runPluginRules: the diagnostics a rule returns", () => {
	it("hands a rule what every plugin gave, by plugin", () => {
		const data = { "acme:style": { words: ["asap"] }, "acme:other": 1 };
		let seen: unknown;
		run(
			[
				{
					id: "acme:style/phrase",
					level: "warn",
					check: (_tree: unknown, ctx: { data: unknown }) => {
						seen = ctx.data;
						return [];
					},
				} as unknown as LintRuleDef,
			],
			"document",
			{ data },
		);
		expect(seen).toBe(data);
	});

	it("keeps the diagnostics of a declared rule with the declared level", () => {
		const diagnostics = run([
			{
				id: "acme:style/phrase",
				level: "warn",
				check: () => [found("acme:style/phrase")],
			} as LintRuleDef,
		]);
		expect(diagnostics).toEqual([
			{
				ruleId: "acme:style/phrase",
				level: "warn",
				anchor: {
					startLine: 1,
					endLine: 1,
					offsets: { start: 0, end: 1 },
				},
				message: { key: "acme_style_message", inputs: {} },
			},
		]);
	});

	it("takes the level from the declaration, whatever the diagnostic carries", () => {
		const diagnostics = run([
			{
				id: "acme:style/phrase",
				level: "error",
				check: () => [
					{ ...found("acme:style/phrase"), level: "info" } as PluginDiagnostic,
				],
			},
		]);
		expect(diagnostics.map((d) => d.level)).toEqual(["error"]);
	});

	it("accepts an instance part on a dynamic rule, and the plain ID too", () => {
		const diagnostics = run([
			{
				id: "acme:style/phrase",
				level: "warn",
				instances: "dynamic",
				check: () => [
					found("acme:style/phrase:asap"),
					found("acme:style/phrase"),
				],
			},
		]);
		expect(diagnostics.map((d) => d.ruleId)).toEqual([
			"acme:style/phrase:asap",
			"acme:style/phrase",
		]);
	});

	it("reports a crash and drops every diagnostic of the rule when it names an instance on a static rule", () => {
		const diagnostics = run([
			{
				id: "acme:style/phrase",
				level: "warn",
				check: () => [
					found("acme:style/phrase"),
					found("acme:style/phrase:asap"),
				],
			},
		]);
		expect(diagnostics).toEqual([crashOf("acme:style/phrase")]);
	});

	it("reports a crash when the instance part does not match the grammar", () => {
		const diagnostics = run([
			{
				id: "acme:style/phrase",
				level: "warn",
				instances: "dynamic",
				check: () => [found("acme:style/phrase:Not-Valid")],
			},
		]);
		expect(diagnostics).toEqual([crashOf("acme:style/phrase")]);
	});

	it("reports a crash for a rule the plugin did not declare, an alias, and a core rule", () => {
		for (const ruleId of [
			"acme:style/other",
			"acme:style/old-name",
			"core/image-alt",
			"not a rule",
		]) {
			const diagnostics = run([
				{
					id: "acme:style/phrase",
					level: "warn",
					aliases: ["acme:style/old-name"],
					check: () => [found(ruleId)],
				},
			]);
			expect(diagnostics, ruleId).toEqual([crashOf("acme:style/phrase")]);
		}
	});

	it("reports a crash for offsets outside the text or in reverse order", () => {
		for (const [start, end] of [
			[0, text.length + 1],
			[-1, 2],
			[5, 2],
		] as const) {
			const diagnostics = run([
				{
					id: "acme:style/phrase",
					level: "warn",
					check: () => [found("acme:style/phrase", start, end)],
				},
			]);
			expect(diagnostics, `${start}..${end}`).toEqual([
				crashOf("acme:style/phrase"),
			]);
		}
	});

	it("reports a crash when the check throws, or returns something that is not a list", () => {
		const thrower: LintRuleDef = {
			id: "acme:style/phrase",
			level: "warn",
			check: () => {
				throw new Error("boom");
			},
		};
		const notAList: LintRuleDef = {
			id: "acme:style/phrase",
			level: "warn",
			check: () => undefined as unknown as PluginDiagnostic[],
		};
		expect(run([thrower])).toEqual([crashOf("acme:style/phrase")]);
		expect(run([notAList])).toEqual([crashOf("acme:style/phrase")]);
	});

	it("keeps the other rules' diagnostics when one rule is at fault", () => {
		const diagnostics = run([
			{
				id: "acme:style/broken",
				level: "warn",
				check: () => {
					throw new Error("boom");
				},
			},
			{
				id: "acme:style/fine",
				level: "info",
				check: () => [found("acme:style/fine")],
			},
		]);
		expect(diagnostics.map((d) => d.ruleId)).toEqual([
			"core/lint-crashed",
			"acme:style/fine",
		]);
		expect(diagnostics[0]?.message.inputs).toEqual({
			plugin: "acme:style",
			check: "acme:style/broken",
		});
	});

	it("gives a crash the level of the core catalogue and the span it is anchored to", () => {
		const diagnostics = run(
			[
				{
					id: "acme:style/phrase",
					level: "warn",
					scope: "block",
					check: () => {
						throw new Error("boom");
					},
				},
			],
			"block",
			{ span: { start: 2, end: 16 } },
		);
		expect(diagnostics).toEqual([
			{
				ruleId: "core/lint-crashed",
				level: "critical",
				anchor: {
					startLine: 1,
					endLine: 3,
					offsets: { start: 2, end: 16 },
				},
				message: {
					key: "diagnostic_lint_crashed",
					inputs: { plugin: "acme:style", check: "acme:style/phrase" },
				},
			},
		]);
	});
});

describe("runPluginRules: scope and context", () => {
	it("runs a rule in its own scope only, and a document scope by default", () => {
		const block: LintRuleDef = {
			id: "acme:style/block",
			level: "warn",
			scope: "block",
			check: () => [found("acme:style/block")],
		};
		const document: LintRuleDef = {
			id: "acme:style/document",
			level: "warn",
			check: () => [found("acme:style/document")],
		};
		expect(run([block, document], "block").map((d) => d.ruleId)).toEqual([
			"acme:style/block",
		]);
		expect(run([block, document], "document").map((d) => d.ruleId)).toEqual([
			"acme:style/document",
		]);
	});

	it("skips a rule without a check (one that only a lintBody reports)", () => {
		expect(run([{ id: "acme:style/phrase", level: "warn" }])).toEqual([]);
	});

	it("hands the rule the protocol, its type, the locale and time zone, and its own settings only", () => {
		const seen: unknown[] = [];
		run([
			{
				id: "acme:style/phrase",
				level: "info",
				check: (_tree, ctx) => {
					seen.push(ctx);
					return [];
				},
			},
		]);
		expect(seen).toEqual([
			{
				locale: "en",
				timeZone: "UTC",
				protocol: rules.protocol,
				type: rules.type,
				settings: { phrase: "asap" },
				directory: [],
				data: {},
			},
		]);
	});

	it("gives the rule the tree it was run on", () => {
		const seen: unknown[] = [];
		run([
			{
				id: "acme:style/phrase",
				level: "info",
				check: (checked) => {
					seen.push(checked);
					return [];
				},
			},
		]);
		expect(seen).toEqual([tree]);
	});

	it("reads an undefined settings snapshot for a plugin the context does not name", () => {
		const seen: unknown[] = [];
		runPluginRules({
			registrations: [
				{
					pluginId: "acme:none",
					contribution: {
						lintRules: [
							{
								id: "acme:none/rule",
								level: "info",
								check: (_tree, ctx) => {
									seen.push(ctx.settings);
									return [];
								},
							},
						],
					},
				},
			],
			scope: "document",
			tree,
			text,
			span: { start: 0, end: 0 },
			locale: "de",
			timeZone: "Europe/Berlin",
			rules,
			directory: [],
			data: {},
		});
		expect(seen).toEqual([undefined]);
	});

	it("runs the rules of every registration, in registration order", () => {
		const order: string[] = [];
		const make = (pluginId: string) => ({
			pluginId,
			contribution: {
				lintRules: [
					{
						id: `${pluginId}/rule`,
						level: "info" as const,
						check: () => {
							order.push(pluginId);
							return [];
						},
					},
				],
			},
		});
		runPluginRules({
			registrations: [make("acme:one"), make("acme:two")],
			scope: "document",
			tree,
			text,
			span: { start: 0, end: 0 },
			locale: "en",
			timeZone: "UTC",
			rules,
			directory: [],
			data: {},
		});
		expect(order).toEqual(["acme:one", "acme:two"]);
	});

	it("runs nothing for a registration that declares no lint rules", () => {
		expect(
			runPluginRules({
				registrations: [{ pluginId: "acme:none", contribution: {} }],
				scope: "document",
				tree,
				text,
				span: { start: 0, end: 0 },
				locale: "en",
				timeZone: "UTC",
				rules,
				directory: [],
				data: {},
			}),
		).toEqual([]);
	});
});
