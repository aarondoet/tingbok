/*
 * The host's side of quick fixes: a provider that throws offers nothing, and applying a fix lints
 * the text again, re-runs the provider for the same rule and anchor, and writes one structured edit
 * only when the chosen fix is still offered. The provider here is test-local (the core fixes come
 * with the rules they repair).
 */
import * as Y from "@y/y";
import type { Diagnostic, ProtocolTree, QuickFix } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import { markRewritten } from "./edit.ts";
import type { LintContext, LintOptions } from "./lint.ts";
import {
	applyQuickFix,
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
			label: {
				key: "diagnostic_unknown_flag",
				inputs: {},
			} as unknown as QuickFix["label"],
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
				label: {} as QuickFix["label"],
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
				label: {} as QuickFix["label"],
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
		const secondOnly: QuickFixProvider = (diagnostic, tree, ctx) =>
			diagnostic.anchor.startLine === 2 ? flagFixes(diagnostic, tree, ctx) : [];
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
