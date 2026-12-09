/*
 * The lint conformance checks against a stand-in engine: every check's pass and failure branches, each
 * suppression form on its own, and the quick fixes that do and do not remove their diagnostic. The
 * stand-in reads three words as diagnostics ("TBD" warn, "ASAP" a dynamic instance, "SECRET" critical)
 * and honours the suppression forms the scenario names; the real engine is tested in the application.
 */
import { describe, expect, it } from "vitest";
import type { PluginId } from "../plugin/id.ts";
import type { PluginManifest } from "../plugin/manifest.ts";
import type {
	Diagnostic,
	LintRuleDef,
	PluginDiagnostic,
	ProtocolTree,
	QuickFixContext,
} from "../syntax/types.ts";
import {
	type ConformanceCheck,
	conformanceChecks,
	type SyntaxHarness,
} from "./conformance.ts";
import type { TestDatabaseConfig, TestPlugin } from "./host.ts";

const ID = "acme:demo" as PluginId;

const NAMES = [
	"names its lint rules in its own namespace, in kebab case",
	"declares a level, a scope and instances that the host accepts, and a check or a lintBody",
	"runs its lint checks as pure functions of the tree",
	"suppresses each of its diagnostics end to end, and never a critical one",
	"offers quick fixes that remove the diagnostic they are offered for",
];

const context = {
	locale: "en",
	timeZone: "UTC",
	protocol: {
		id: "p",
		date: undefined as never,
		status: "draft",
	},
	type: { id: "t", shortName: "T" },
	settings: undefined,
	now: () => undefined as never,
} as unknown as QuickFixContext;

/** The occurrences of a word in a text, as diagnostics of one rule. */
function scan(
	text: string,
	word: string,
	ruleId: string,
	level: Diagnostic["level"],
): Diagnostic[] {
	const found: Diagnostic[] = [];
	const lines = text.split("\n");
	let lineStart = 0;
	lines.forEach((line, index) => {
		let at = line.indexOf(word);
		while (at !== -1) {
			const start = lineStart + at;
			found.push({
				ruleId,
				level,
				anchor: {
					startLine: index + 1,
					endLine: index + 1,
					offsets: { start, end: start + word.length },
				},
				message: { key: "demo", inputs: {} },
			});
			at = line.indexOf(word, at + word.length);
		}
		lineStart += line.length + 1;
	});
	return found;
}

/** The rules' checks on a tree's text, as the plugin's diagnostics. */
function hits(
	tree: ProtocolTree,
	word: string,
	ruleId: string,
): PluginDiagnostic[] {
	return scan(
		(tree as unknown as { text: string }).text,
		word,
		ruleId,
		"warn",
	).map(({ ruleId: id, anchor, message }) => ({ ruleId: id, anchor, message }));
}

interface Scenario {
	/** The suppression forms the stand-in honours: the instance comment, the scope attribute, the block key. */
	honour?: readonly ("line" | "scope" | "key")[];
	/** Whether the stand-in lets a critical diagnostic be suppressed. */
	suppressCritical?: boolean;
	/** The rules the plugin declares, to replace the defaults. */
	rules?: LintRuleDef[];
	/** The samples the checks run on. */
	samples?: string[];
}

/** The stand-in engine for a scenario. */
function engine(scenario: Scenario = {}): SyntaxHarness {
	const honour = scenario.honour ?? ["line", "scope", "key"];
	const samples = scenario.samples ?? [
		"## One\n\nA TBD word.\n\n## Two ASAP {x=1}\n\n- ASAP item\n\n## Three TBD\n\n```demo\n---\nowner: me\n---\nTBD in a block\n```\n\n```demo\nno front matter TBD\n```\n\nASAP at the top\n\nA SECRET note.\n",
	];
	const tree = (text: string): ProtocolTree => {
		const children: unknown[] = [];
		const lines = text.split("\n");
		let offset = 0;
		let open: { line: number; start: number } | undefined;
		lines.forEach((line, index) => {
			if (line.startsWith("```")) {
				if (open === undefined) {
					open = { line: index + 1, start: offset };
				} else {
					children.push({
						type: "block",
						position: {
							start: { line: open.line, offset: open.start },
							end: { line: index + 1, offset: offset + line.length },
						},
					});
					open = undefined;
				}
			}
			offset += line.length + 1;
		});
		return { type: "root", text, children } as unknown as ProtocolTree;
	};
	const ruleIds = ["acme:demo/tbd", "acme:demo/word:asap", "acme:demo/secret"];
	return {
		samples,
		context,
		parse: tree,
		serialize: (value) => (value as unknown as { text: string }).text,
		lint(text) {
			const found: Diagnostic[] = [
				...scan(text, "TBD", "acme:demo/tbd", "warn"),
				...scan(text, "ASAP", "acme:demo/word:asap", "warn"),
				...scan(text, "SECRET", "acme:demo/secret", "critical"),
			];
			const out: Diagnostic[] = [];
			for (const d of found) {
				const forms = {
					line: text.includes(`lint-ignore ${d.ruleId}`),
					scope: text.includes(`lint-ignore=${d.ruleId}`),
					key: text.includes(`  - rule: ${d.ruleId}`),
				};
				const honoured = (["line", "scope", "key"] as const).find(
					(form) => forms[form] && honour.includes(form),
				);
				const critical = d.level === "critical";
				const suppressed =
					honoured !== undefined &&
					(!critical || scenario.suppressCritical === true);
				out.push(suppressed ? { ...d, suppression: { scope: "instance" } } : d);
			}
			for (const ruleId of ruleIds) {
				if (
					text.includes(`lint-ignore ${ruleId}`) &&
					ruleId.endsWith("secret")
				) {
					out.push({
						ruleId: "core/unsuppressible",
						level: "warn",
						anchor: { startLine: 1, endLine: 1, offsets: { start: 0, end: 0 } },
						message: { key: "demo", inputs: {} },
					});
				}
			}
			return out;
		},
	};
}

/** The plugin's default rules: a warn rule with a quick fix, a dynamic rule, and a critical rule. */
function defaultRules(): LintRuleDef[] {
	return [
		{
			id: "acme:demo/tbd",
			level: "warn",
			check: (tree) => hits(tree, "TBD", "acme:demo/tbd"),
			quickFixes: () => [
				{
					id: "done",
					label: undefined as never,
					apply(tree) {
						const value = tree as unknown as { text: string };
						value.text = value.text.replaceAll("TBD", "DONE");
					},
				},
			],
		},
		{
			id: "acme:demo/word",
			level: "warn",
			instances: "dynamic",
			check: (tree) => hits(tree, "ASAP", "acme:demo/word:asap"),
		},
		{
			id: "acme:demo/secret",
			level: "critical",
			check: (tree) => hits(tree, "SECRET", "acme:demo/secret"),
		},
	];
}

/** The plugin with the given rules; a `lintBody` may report a rule that has no check. */
function plugin(
	rules: LintRuleDef[],
	extra: Record<string, unknown> = {},
): TestPlugin {
	return {
		manifest: {
			id: ID,
			version: "1.0.0",
			syntax: { lintRules: rules, ...extra },
		} as unknown as PluginManifest,
	};
}

/** The lint checks of a plugin, with the stand-in engine when a scenario gives one. */
function checks(
	plugins: TestPlugin[],
	syntax?: SyntaxHarness,
): ConformanceCheck[] {
	return conformanceChecks({
		plugins,
		id: ID,
		database: () => ({}) as TestDatabaseConfig,
		...(syntax === undefined ? {} : { syntax }),
	}).filter((check) => NAMES.includes(check.name));
}

/** The check of a name. */
function named(list: ConformanceCheck[], name: string): ConformanceCheck {
	const found = list.find((check) => check.name === name);
	if (found === undefined) throw new Error(`no check named ${name}`);
	return found;
}

describe("lint conformance against a stand-in engine", () => {
	it("passes a plugin whose rules are suppressed by every form, and fixed by their quick fix", async () => {
		const list = checks([plugin(defaultRules())], engine());
		expect(list).toHaveLength(5);
		for (const check of list) {
			await check.run();
		}
	});

	it("passes a rule that only the block type's lintBody reports", async () => {
		const rules: LintRuleDef[] = [
			{ id: "acme:demo/reported", level: "info" },
			{
				id: "acme:demo/word",
				level: "warn",
				instances: "static",
				scope: "block",
				check: () => [],
			},
		];
		const list = checks([plugin(rules, { lintBody: () => [] })]);
		await named(list, NAMES[1] as string).run();
	});

	it("lets a plugin without lint rules pass the lint checks", async () => {
		const list = checks([plugin([])], engine());
		for (const check of list) {
			await check.run();
		}
	});

	it("fails a rule that names an ID outside the plugin or not in kebab case, and an alias that is", async () => {
		const outside = checks([
			plugin([{ id: "other:demo/tbd", level: "warn", check: () => [] }]),
		]);
		await expect(async () =>
			named(outside, NAMES[0] as string).run(),
		).rejects.toThrow("other:demo/tbd");
		const alias = checks([
			plugin([
				{
					id: "acme:demo/tbd",
					level: "warn",
					aliases: ["x:y/z"],
					check: () => [],
				},
			]),
		]);
		await expect(async () =>
			named(alias, NAMES[0] as string).run(),
		).rejects.toThrow("x:y/z");
		const notKebab = checks([
			plugin([{ id: "acme:demo/Bad_Name", level: "warn", check: () => [] }]),
		]);
		await expect(async () =>
			named(notKebab, NAMES[0] as string).run(),
		).rejects.toThrow("acme:demo/Bad_Name");
	});

	it("fails a rule with a level, scope or instances that the host does not accept, and one with neither a check nor a lintBody", async () => {
		const cases: [LintRuleDef, string][] = [
			[
				{ id: "acme:demo/a", level: "fatal" as never, check: () => [] },
				"acme:demo/a level",
			],
			[
				{
					id: "acme:demo/b",
					level: "warn",
					scope: "file" as never,
					check: () => [],
				},
				"acme:demo/b scope",
			],
			[
				{
					id: "acme:demo/c",
					level: "warn",
					instances: "many" as never,
					check: () => [],
				},
				"acme:demo/c instances",
			],
			[{ id: "acme:demo/d", level: "warn" }, "acme:demo/d needs a check"],
		];
		for (const [rule, message] of cases) {
			const list = checks([plugin([rule])]);
			await expect(async () =>
				named(list, NAMES[1] as string).run(),
			).rejects.toThrow(message);
		}
	});

	it("fails a check whose result changes between two calls, or that changes the tree", async () => {
		let calls = 0;
		const drifting = checks(
			[
				plugin([
					{
						id: "acme:demo/tbd",
						level: "warn",
						check: (tree) => {
							calls += 1;
							return calls === 1 ? hits(tree, "TBD", "acme:demo/tbd") : [];
						},
					},
				]),
			],
			engine(),
		);
		await expect(async () =>
			named(drifting, NAMES[2] as string).run(),
		).rejects.toThrow("repeats its result");
		const mutating = checks(
			[
				plugin([
					{
						id: "acme:demo/tbd",
						level: "warn",
						check: (tree) => {
							(tree as unknown as { text: string }).text += " changed";
							return [];
						},
					},
				]),
			],
			engine(),
		);
		await expect(async () =>
			named(mutating, NAMES[2] as string).run(),
		).rejects.toThrow("leaves the tree unchanged");
	});

	it("runs the purity check past a rule that a lintBody reports, which has no check", async () => {
		const reported: LintRuleDef[] = [
			{ id: "acme:demo/reported", level: "info" },
			{
				id: "acme:demo/tbd",
				level: "warn",
				check: (tree) => hits(tree, "TBD", "acme:demo/tbd"),
			},
		];
		const list = checks([plugin(reported, { lintBody: () => [] })], engine());
		await named(list, NAMES[2] as string).run();
	});

	it("fails a rule whose diagnostic no suppression form can reach", async () => {
		const list = checks([plugin(defaultRules())], engine({ honour: [] }));
		await expect(async () =>
			named(list, NAMES[3] as string).run(),
		).rejects.toThrow(
			"acme:demo/tbd is suppressed by its instance comment, or by its block key",
		);
	});

	it("fails when the scope attribute does not suppress a heading or an item that the instance comment does", async () => {
		const list = checks(
			[plugin(defaultRules())],
			engine({ honour: ["line"], samples: ["## Two ASAP\n\n- item TBD\n"] }),
		);
		await expect(async () =>
			named(list, NAMES[3] as string).run(),
		).rejects.toThrow("is not suppressed by its scope attribute");
	});

	it("suppresses a diagnostic inside a block by its block key, where no instance comment reaches it", async () => {
		const list = checks(
			[plugin(defaultRules())],
			engine({
				honour: ["key", "scope"],
				samples: ["```demo\n---\nowner: me\n---\nTBD in a block\n```\n"],
			}),
		);
		await named(list, NAMES[3] as string).run();
	});

	it("fails a critical rule that a suppression takes effect on", async () => {
		const list = checks(
			[plugin(defaultRules())],
			engine({ suppressCritical: true }),
		);
		await expect(async () =>
			named(list, NAMES[3] as string).run(),
		).rejects.toThrow("acme:demo/secret is critical and not suppressed");
	});

	it("fails a critical rule whose suppression is not reported as unsuppressible", async () => {
		const quiet = {
			...engine(),
			lint: (text: string) =>
				engine()
					.lint(text)
					.filter((d) => d.ruleId !== "core/unsuppressible"),
		};
		const list = checks([plugin(defaultRules())], quiet);
		await expect(async () =>
			named(list, NAMES[3] as string).run(),
		).rejects.toThrow("reports core/unsuppressible");
	});

	it("fails a quick fix that does not remove its diagnostic, and one that changes between two calls", async () => {
		const inert = defaultRules().map((rule) =>
			rule.id === "acme:demo/tbd"
				? {
						...rule,
						quickFixes: () => [
							{ id: "none", label: undefined as never, apply: () => undefined },
						],
					}
				: rule,
		);
		const list = checks([plugin(inert)], engine());
		await expect(async () =>
			named(list, NAMES[4] as string).run(),
		).rejects.toThrow("fix none of acme:demo/tbd removes it");
		let calls = 0;
		const drifting = defaultRules().map((rule) =>
			rule.id === "acme:demo/tbd"
				? {
						...rule,
						quickFixes: () => {
							calls += 1;
							return [
								{
									id: `fix-${calls}`,
									label: undefined as never,
									apply: () => undefined,
								},
							];
						},
					}
				: rule,
		);
		const list2 = checks([plugin(drifting)], engine());
		await expect(async () =>
			named(list2, NAMES[4] as string).run(),
		).rejects.toThrow("offers the same fixes twice");
	});

	it("applies a quick fix that returns a new tree instead of changing its own", async () => {
		const returning = defaultRules().map((rule) =>
			rule.id === "acme:demo/tbd"
				? {
						...rule,
						quickFixes: () => [
							{
								id: "returned",
								label: undefined as never,
								apply: (tree: ProtocolTree) =>
									({
										...(tree as unknown as {
											text: string;
											type: string;
											children: unknown[];
										}),
										text: (tree as unknown as { text: string }).text.replaceAll(
											"TBD",
											"DONE",
										),
									}) as unknown as ProtocolTree,
							},
						],
					}
				: rule,
		);
		const list = checks([plugin(returning)], engine());
		await named(list, NAMES[4] as string).run();
	});
});
