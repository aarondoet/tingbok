/*
 * The host's side of quick fixes: a provider that throws offers nothing, and applying a fix lints
 * the text again, re-runs the provider for the same rule and anchor, and writes one structured edit
 * only when the chosen fix is still offered. The provider here is test-local (the core fixes come
 * with the rules they repair).
 */
import * as Y from "@y/y";
import type { Diagnostic, ProtocolTree, QuickFix } from "@tingbok/plugin-sdk";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { markRewritten } from "./edit.ts";
import type { LintContext, LintOptions } from "./lint.ts";
import { lintRoot } from "./lint.ts";
import { parse } from "./parse.ts";
import {
	applyQuickFix,
	providerFor,
	quickFixesOf,
	type QuickFixProvider,
} from "./quickfix.ts";
import { createSyntaxRegistry } from "./registry.ts";
import { suggestReplacements } from "./suggest.ts";

const registry = createSyntaxRegistry([]);

const context: LintContext = {
	locale: "en",
	timeZone: "UTC",
	directory: [],
	attendees: [],
	earlierOccurrences: [],
	attachments: [],
};

const lint: LintOptions = { registry, context };

/** The quick-fix context of the tests: a fixed clock and the lint context. */
const fixContext = {
	...context,
	protocol: { id: "p", date: undefined, status: "draft" },
	type: { id: "t", shortName: "T" },
	settings: {},
	now: () => {
		throw new Error("no clock in this test");
	},
} as unknown as Parameters<QuickFixProvider>[2];

/** A node of the tree as the flag fix reads it. */
interface Located {
	position?: { start: { offset: number } };
}

/** A heading or list item with its attribute flags. */
interface Line extends Located {
	attributes: { flags: string[] };
}

/**
 * The path from the root's children down to the line (heading or list item) that starts at an
 * offset: the line is last, its ancestors before it. Empty when no line starts there.
 */
function pathTo(
	nodes: readonly Located[],
	offset: number,
): (Located & { attributes?: unknown })[] {
	for (const node of nodes as (Located & { children?: Located[] })[]) {
		if (node.position?.start.offset === offset) {
			return [node];
		}
		const inner = pathTo(node.children ?? [], offset);
		if (inner.length > 0) {
			return [node, ...inner];
		}
	}
	return [];
}

/** Offers "Replace with <flag>" for an unknown flag, by the suggestion helper. */
function flagFixes(diagnostic: Diagnostic, tree: ProtocolTree): QuickFix[] {
	const flag = String(diagnostic.message.inputs.flag);
	return suggestReplacements(flag, ["internal"], { max: 5 }).map(
		(candidate) => ({
			id: `replace:${candidate}`,
			label: { key: "diagnostic_unknown_flag", inputs: {} },
			apply(current: ProtocolTree) {
				const path = pathTo(
					current.children as unknown as Located[],
					diagnostic.anchor.offsets.start,
				);
				const line = path[path.length - 1] as unknown as Line;
				line.attributes.flags = line.attributes.flags.map((item) =>
					item === flag ? candidate : item,
				);
				// The line and its ancestors are written canonically; the rest is copied.
				markRewritten(path);
				void tree;
			},
		}),
	);
}

const providers = (ruleId: string): QuickFixProvider | undefined =>
	ruleId === "core/unknown-flag" ? flagFixes : undefined;

/** A document with one unknown flag, and a Yjs text holding it. */
function protocol(text = "## One {intrnal}\n") {
	const doc = new Y.Doc();
	const ytext = doc.get("source");
	ytext.insert(0, text);
	return ytext;
}

const flagSnapshot = {
	ruleId: "core/unknown-flag",
	anchorText: "## One {intrnal}",
};

describe("quickFixesOf", () => {
	const diagnostic = {
		ruleId: "core/unknown-flag",
		level: "warn",
		anchor: { startLine: 1, endLine: 1, offsets: { start: 0, end: 16 } },
		message: { key: "x", inputs: { flag: "intrnal" } },
	} as Diagnostic;
	const tree = { type: "root", access: "public", children: [] } as ProtocolTree;

	it("offers nothing without a provider", () => {
		expect(quickFixesOf(undefined, diagnostic, tree, fixContext)).toEqual([]);
	});

	it("returns the provider's fixes", () => {
		const fixes = quickFixesOf(flagFixes, diagnostic, tree, fixContext);
		expect(fixes.map((fix) => fix.id)).toEqual(["replace:internal"]);
	});

	it("counts a throwing provider as offering nothing", () => {
		const thrower: QuickFixProvider = () => {
			throw new Error("boom");
		};
		expect(quickFixesOf(thrower, diagnostic, tree, fixContext)).toEqual([]);
	});

	it("counts a provider that does not return a list as offering nothing", () => {
		const wrong = (() => "nope") as unknown as QuickFixProvider;
		expect(quickFixesOf(wrong, diagnostic, tree, fixContext)).toEqual([]);
	});
});

describe("applyQuickFix", () => {
	it("applies the chosen fix as one edit and writes the replacement", () => {
		const ytext = protocol();
		const outcome = applyQuickFix({
			ytext,
			origin: "user",
			registry,
			lint,
			providerFor: providers,
			context: fixContext,
			snapshot: flagSnapshot,
			fixId: "replace:internal",
		});
		expect(outcome).toEqual({ status: "applied" });
		expect(ytext.toString()).toBe("## One {internal}\n");
	});

	it("writes nothing when the chosen fix ID is not offered", () => {
		const ytext = protocol();
		const outcome = applyQuickFix({
			ytext,
			origin: "user",
			registry,
			lint,
			providerFor: providers,
			context: fixContext,
			snapshot: flagSnapshot,
			fixId: "replace:nothing",
		});
		expect(outcome).toEqual({ status: "changed" });
		expect(ytext.toString()).toBe("## One {intrnal}\n");
	});

	it("writes nothing when the diagnostic has gone since the menu opened", () => {
		const ytext = protocol("## One {internal}\n");
		const outcome = applyQuickFix({
			ytext,
			origin: "user",
			registry,
			lint,
			providerFor: providers,
			context: fixContext,
			snapshot: flagSnapshot,
			fixId: "replace:internal",
		});
		expect(outcome).toEqual({ status: "changed" });
		expect(ytext.toString()).toBe("## One {internal}\n");
	});

	it("writes nothing when the anchor text has changed meanwhile", () => {
		const ytext = protocol("## Two {intrnal}\n");
		const outcome = applyQuickFix({
			ytext,
			origin: "user",
			registry,
			lint,
			providerFor: providers,
			context: fixContext,
			snapshot: flagSnapshot,
			fixId: "replace:internal",
		});
		expect(outcome).toEqual({ status: "changed" });
		expect(ytext.toString()).toBe("## Two {intrnal}\n");
	});

	it("writes nothing when the rule has no provider", () => {
		const ytext = protocol();
		const outcome = applyQuickFix({
			ytext,
			origin: "user",
			registry,
			lint,
			providerFor: () => undefined,
			context: fixContext,
			snapshot: flagSnapshot,
			fixId: "replace:internal",
		});
		expect(outcome).toEqual({ status: "changed" });
		expect(ytext.toString()).toBe("## One {intrnal}\n");
	});

	it("leaves the text unchanged when apply throws", () => {
		const ytext = protocol();
		const throwing: QuickFixProvider = (diagnostic) => [
			{
				id: "boom",
				label: { key: "test", inputs: {} },
				apply() {
					throw new Error(`cannot apply ${diagnostic.ruleId}`);
				},
			},
		];
		const outcome = applyQuickFix({
			ytext,
			origin: "user",
			registry,
			lint,
			providerFor: (ruleId) =>
				ruleId === "core/unknown-flag" ? throwing : undefined,
			context: fixContext,
			snapshot: flagSnapshot,
			fixId: "boom",
		});
		expect(outcome).toEqual({ status: "failed" });
		expect(ytext.toString()).toBe("## One {intrnal}\n");
	});

	it("attributes the write to the acting user's origin", () => {
		const ytext = protocol();
		const origins: unknown[] = [];
		ytext.doc?.on("afterTransaction", (transaction: { origin: unknown }) => {
			origins.push(transaction.origin);
		});
		applyQuickFix({
			ytext,
			origin: "acting-user",
			registry,
			lint,
			providerFor: providers,
			context: fixContext,
			snapshot: flagSnapshot,
			fixId: "replace:internal",
		});
		expect(origins).toEqual(["acting-user"]);
	});

	it("takes the tree that apply returns", () => {
		const ytext = protocol();
		const returning: QuickFixProvider = () => [
			{
				id: "returns",
				label: { key: "test", inputs: {} },
				apply(current: ProtocolTree) {
					const line = (current.children as unknown as Line[])[0] as Line;
					line.attributes.flags = ["internal"];
					markRewritten([line]);
					return current;
				},
			},
		];
		const outcome = applyQuickFix({
			ytext,
			origin: "user",
			registry,
			lint,
			providerFor: (ruleId) =>
				ruleId === "core/unknown-flag" ? returning : undefined,
			context: fixContext,
			snapshot: flagSnapshot,
			fixId: "returns",
		});
		expect(outcome).toEqual({ status: "applied" });
		expect(ytext.toString()).toBe("## One {internal}\n");
	});

	it("looks past a diagnostic that offers no fix to the next one with the same anchor", () => {
		const ytext = protocol("- Item {intrnal}\n- Item {intrnal}\n");
		const secondOnly: QuickFixProvider = (diagnostic, tree) =>
			diagnostic.anchor.startLine === 2 ? flagFixes(diagnostic, tree) : [];
		const outcome = applyQuickFix({
			ytext,
			origin: "user",
			registry,
			lint,
			providerFor: (ruleId) =>
				ruleId === "core/unknown-flag" ? secondOnly : undefined,
			context: fixContext,
			snapshot: { ruleId: "core/unknown-flag", anchorText: "- Item {intrnal}" },
			fixId: "replace:internal",
		});
		expect(outcome).toEqual({ status: "applied" });
		expect(ytext.toString()).toBe("- Item {intrnal}\n- Item {internal}\n");
	});
});

describe("applying a fix, over generated documents", () => {
	const typos = ["intrnal", "internl", "interal", "internall", "internnal"];
	const before = fc.constantFrom("", "Intro text.\n\n", "- item\n\n");
	const after = fc.constantFrom("", "\nTrailing text.\n");
	const unknownFlags = (text: string) =>
		lintRoot(parse(text, registry.parseOptions), text, lint).filter(
			(diagnostic) => diagnostic.ruleId === "core/unknown-flag",
		);

	it("changes only its line, removes its diagnostic and is one undo step", async () => {
		await fc.assert(
			fc.property(
				before,
				fc.constantFrom(...typos),
				after,
				(pre, typo, post) => {
					const line = `## One {${typo}}`;
					const text = `${pre}${line}\n${post}`;
					const ytext = protocol(text);
					const undo = new Y.UndoManager(ytext, {
						trackedOrigins: new Set(["user"]),
						captureTimeout: 0,
					});
					const [diagnostic] = unknownFlags(text);
					expect(diagnostic).toBeDefined();
					const outcome = applyQuickFix({
						ytext,
						origin: "user",
						registry,
						lint,
						providerFor: providers,
						context: fixContext,
						snapshot: {
							ruleId: "core/unknown-flag",
							anchorText: line,
						},
						fixId: "replace:internal",
					});
					expect(outcome).toEqual({ status: "applied" });
					// Only the flag of the heading changed; the text around it is byte for byte the same.
					expect(ytext.toString()).toBe(`${pre}## One {internal}\n${post}`);
					expect(unknownFlags(ytext.toString())).toHaveLength(0);
					// The fix is one undo step.
					undo.undo();
					expect(ytext.toString()).toBe(text);
				},
			),
			{ numRuns: 100, seed: 20261215 },
		);
	});

	it("changes nothing when the problem has changed since the menu opened", async () => {
		await fc.assert(
			fc.property(
				before,
				fc.constantFrom(...typos),
				after,
				(pre, typo, post) => {
					const line = `## One {${typo}}`;
					// The flag is already fixed by someone else: the diagnostic and its fix are gone.
					const text = `${pre}## One {internal}\n${post}`;
					const ytext = protocol(text);
					const outcome = applyQuickFix({
						ytext,
						origin: "user",
						registry,
						lint,
						providerFor: providers,
						context: fixContext,
						snapshot: { ruleId: "core/unknown-flag", anchorText: line },
						fixId: "replace:internal",
					});
					expect(outcome).toEqual({ status: "changed" });
					expect(ytext.toString()).toBe(text);
				},
			),
			{ numRuns: 100, seed: 20261215 },
		);
	});
});

describe("the quick fixes of a plugin's rule", () => {
	it("read the settings of their own plugin and what every plugin gave, also when they are applied", () => {
		const seen: unknown[] = [];
		const rule = {
			id: "acme:style/phrase",
			level: "warn" as const,
			check: () => [],
			quickFixes: (
				_diagnostic: unknown,
				_tree: unknown,
				ctx: { settings: unknown; data: unknown },
			) => {
				seen.push([ctx.settings, ctx.data]);
				return [
					{
						id: "fix",
						label: { key: "test", inputs: {} },
						apply: (_current: unknown, own: { settings: unknown }) => {
							seen.push(own.settings);
						},
					},
				];
			},
		};
		const provider = providerFor(
			createSyntaxRegistry([
				{
					pluginId: "acme:style",
					contribution: { lintRules: [rule] } as never,
				},
			]),
		)("acme:style/phrase")!;
		const ctx = {
			...fixContext,
			settings: { "acme:style": { words: ["asap"] }, "acme:other": {} },
			data: { "acme:other": 1 },
		};
		const [fix] = provider({} as never, {} as never, ctx);
		fix!.apply({ type: "root", children: [] } as never, ctx);
		expect(seen).toEqual([
			[{ words: ["asap"] }, { "acme:other": 1 }],
			{ words: ["asap"] },
		]);
	});
});
