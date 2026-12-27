/*
 * The lint conformance checks of the SDK, run through the document engine: a plugin whose rules are
 * suppressed end to end and whose quick fixes remove their diagnostics passes; a plugin with a rule
 * outside its namespace, or one the engine cannot declare, fails.
 */
import type {
	PluginId,
	ProtocolTree,
	QuickFixContext,
} from "@tingbok/plugin-sdk";
import type { PluginManifest } from "@tingbok/plugin-sdk";
import {
	type ConformanceCheck,
	conformanceChecks,
	type SyntaxHarness,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import type { Root } from "mdast";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import {
	contribution,
	LINT_PLUGIN_ID,
} from "../../../tests/fixtures/plugins/lint-rules/rules.ts";
import { type LintOptions, lintRoot } from "./lint.ts";
import { parse } from "./parse.ts";
import { serialize } from "./serialize.ts";
import { createSyntaxRegistry } from "./registry.ts";

const SAMPLES = [
	// A word in a paragraph, a word in a heading, a critical word, and a word in a block's body.
	"## One\n\nThis is tbd, and we need it asap.\n\n## Two tbd\n\n## Three\n\nA SECRET note.\n\n## Four\n\n```lintnote\n---\nowner: me\n---\nNothing tbd here.\n```\n",
];

const context: QuickFixContext = {
	locale: "en",
	timeZone: "UTC",
	protocol: {
		id: "protocol-1",
		date: Temporal.PlainDate.from("2026-12-09"),
		status: "draft",
	},
	type: { id: "board", shortName: "Board" },
	settings: { phrases: ["asap"] },
	now: () => Temporal.Instant.from("2026-12-09T10:00:00Z"),
	directory: [],
	data: {},
	attendees: [],
	earlierOccurrences: [],
	attachments: [],
	vocabulary: {
		keys: { protocol: [], blocks: {} },
		dateFields: { protocol: {}, blocks: {} },
		statuses: [],
		flags: [],
		blockNames: [],
		kindOfLang: {},
		forbiddenAncestors: {},
		categories: [],
		proposers: [],
	},
};

/** The fixture's rules, run through the real engine of this repository. */
function engine(samples: readonly string[] = SAMPLES): SyntaxHarness {
	const registry = createSyntaxRegistry([
		{ pluginId: LINT_PLUGIN_ID, contribution },
	]);
	return {
		samples,
		context,
		lint: (text) =>
			lintRoot(parse(text, registry.parseOptions) as Root, text, {
				registry,
				context: {
					locale: context.locale,
					timeZone: context.timeZone,
					directory: [],
					attendees: [],
					earlierOccurrences: [],
					attachments: [],
				},
				rules: {
					protocol: context.protocol,
					type: context.type,
					settings: { [LINT_PLUGIN_ID]: context.settings },
				},
			} satisfies LintOptions),
		parse: (text) =>
			parse(text, registry.parseOptions) as unknown as ProtocolTree,
		serialize: (tree) => serialize(tree as unknown as Root, registry),
	};
}

/** A plugin of the given rules, with the fixture's syntax otherwise. */
function plugin(syntax: unknown, id: string = LINT_PLUGIN_ID): TestPlugin {
	return {
		manifest: { id, version: "1.0.0", syntax } as unknown as PluginManifest,
	};
}

/** The conformance checks of the lint group, by name. */
function lintChecks(
	plugins: TestPlugin[],
	id: string,
	syntax?: SyntaxHarness,
): ConformanceCheck[] {
	const names = [
		"names its lint rules in its own namespace, in kebab case",
		"declares a level, a scope and instances that the host accepts, and a check or a lintBody",
		"runs its lint checks as pure functions of the tree",
		"suppresses each of its diagnostics end to end, and never a critical one",
		"offers quick fixes that remove the diagnostic they are offered for",
	];
	return conformanceChecks({
		plugins,
		id: id as PluginId,
		database: () => ({}) as never,
		...(syntax === undefined ? {} : { syntax }),
	}).filter((check) => names.includes(check.name));
}

describe("lint conformance through the document engine", () => {
	it("passes the fixture plugin, whose rules are suppressed and fixed through the engine", async () => {
		const checks = lintChecks([plugin(contribution)], LINT_PLUGIN_ID, engine());
		expect(checks.map((check) => check.name)).toHaveLength(5);
		for (const check of checks) {
			await check.run();
		}
	});

	it("fails a plugin whose rule is outside its namespace", async () => {
		const misnamed = plugin({
			lintRules: [{ id: "other:lint/tbd", level: "warn", check: () => [] }],
		});
		const [namespace] = lintChecks([misnamed], LINT_PLUGIN_ID);
		await expect(async () => namespace?.run()).rejects.toThrow(
			"lint rule other:lint/tbd is not example:lint/<kebab-case>",
		);
	});

	it("fails a plugin whose lint rule has no check and no lintBody to report it", async () => {
		const unchecked = plugin({
			lintRules: [{ id: "example:lint/bare", level: "warn" }],
		});
		const declared = lintChecks([unchecked], LINT_PLUGIN_ID)[1];
		await expect(async () => declared?.run()).rejects.toThrow(
			"example:lint/bare needs a check, or a lintBody to report it",
		);
	});

	it("fails a plugin whose quick fix does not remove its diagnostic", async () => {
		const inert = {
			...contribution,
			lintRules: contribution.lintRules.map((rule) =>
				rule.id === "example:lint/tbd"
					? {
							...rule,
							quickFixes: () => [
								{
									id: "nothing",
									label: { key: "test", inputs: {} },
									apply: () => undefined,
								},
							],
						}
					: rule,
			),
		};
		const checks = lintChecks([plugin(inert)], LINT_PLUGIN_ID, engine());
		const fixes = checks[4];
		await expect(async () => fixes?.run()).rejects.toThrow(
			"fix nothing of example:lint/tbd removes it",
		);
	});
});
