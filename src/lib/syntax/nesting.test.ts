/*
 * Nesting rules, table-driven: the effective matrix (allow, deny, wildcard, the rules of
 * absent kinds, conflicts), the walk over parsed trees (decisions, todos, internal scopes, heading
 * scopes, task lines), the insert check and the refusal of a structured edit.
 *
 * The contributions are test-only: a decision block (no rules), a todo block that may sit inside an
 * internal scope and owns the task lines, and core's internal scope.
 */
import type { NestingRules, SyntaxContribution } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	buildNestingMatrix,
	CORE_INTERNAL_KIND,
	insertCheck,
	isForbidden,
	isNestingExempt,
	kindOf,
	kindsOfNode,
	type NestingNode,
	type NestingRegistry,
	nestingViolations,
	newViolation,
	NestingRefusedError,
} from "./nesting.ts";
import { parse } from "./parse.ts";
import { createSyntaxRegistry, type Registration } from "./registry.ts";

const DECISION = "test:decisions/decision";
const TODO = "test:todos/todo";

const decision: SyntaxContribution = {
	lang: "decision",
	bare: "yaml",
	body: "markdown",
	schema: v.looseObject({}),
};

const todo: SyntaxContribution = {
	lang: "todo",
	bare: "yaml",
	body: "markdown",
	schema: v.looseObject({}),
	nesting: { inside: { allow: [CORE_INTERNAL_KIND] } },
	identity: {
		namespace: "T",
		taskLines: true,
		assign: async () => undefined,
	},
};

const registrations: Registration[] = [
	{ pluginId: "test:decisions", contribution: decision },
	{ pluginId: "test:todos", contribution: todo },
];

const registry = createSyntaxRegistry(registrations);

/** The matrix of a set of kinds with their rules. */
function matrixOf(entries: [string, NestingRules][]) {
	return buildNestingMatrix(entries.map(([kind, rules]) => ({ kind, rules })));
}

/** The standard v1 pairing: a todo may sit inside an internal scope, and nothing else nests. */
const v1 = matrixOf([
	["t/decision", {}],
	["t/todo", { inside: { allow: [CORE_INTERNAL_KIND] } }],
	[CORE_INTERNAL_KIND, {}],
]);

describe("the effective matrix", () => {
	it.each([
		["t/decision", "t/todo", false],
		["t/decision", "t/decision", false],
		["t/decision", CORE_INTERNAL_KIND, false],
		["t/todo", CORE_INTERNAL_KIND, true],
		["t/todo", "t/todo", false],
		[CORE_INTERNAL_KIND, "t/decision", false],
		[CORE_INTERNAL_KIND, "t/todo", false],
	])("%s inside %s is allowed: %s", (inner, outer, allowed) => {
		expect(v1.allows(inner, outer)).toBe(allowed);
	});

	it("is default-deny: with no rules at all, nothing nests", () => {
		const none = matrixOf([
			["t/a", {}],
			["t/b", {}],
		]);
		expect(none.allows("t/a", "t/b")).toBe(false);
		expect(none.conflicts).toEqual([]);
	});

	it("lets the contains side of the outer kind allow an inner kind", () => {
		const m = matrixOf([
			["t/decision", { contains: { allow: ["t/todo"] } }],
			["t/todo", {}],
		]);
		expect(m.allows("t/todo", "t/decision")).toBe(true);
	});

	it("resolves a pair that one side allows and the other denies to deny, and records it", () => {
		const m = matrixOf([
			["t/decision", { contains: { deny: ["t/todo"] } }],
			["t/todo", { inside: { allow: ["t/decision"] } }],
		]);
		expect(m.allows("t/todo", "t/decision")).toBe(false);
		expect(m.conflicts).toEqual([
			"t/todo inside t/decision: allowed and denied; deny wins",
		]);
	});

	it("records no conflict for a plain deny with no allow", () => {
		const m = matrixOf([
			["t/decision", {}],
			["t/todo", { inside: { deny: ["t/decision"] } }],
		]);
		expect(m.allows("t/todo", "t/decision")).toBe(false);
		expect(m.conflicts).toEqual([]);
	});

	it("matches the wildcard on either side, in allow and in deny", () => {
		const open = matrixOf([
			["t/decision", {}],
			["t/todo", { inside: { allow: ["*"] } }],
			[CORE_INTERNAL_KIND, {}],
		]);
		expect(open.allows("t/todo", "t/decision")).toBe(true);
		expect(open.allows("t/todo", CORE_INTERNAL_KIND)).toBe(true);

		const closed = matrixOf([
			["t/decision", { contains: { deny: ["*"] } }],
			["t/todo", { inside: { allow: ["*"] } }],
		]);
		expect(closed.allows("t/todo", "t/decision")).toBe(false);
		expect(closed.conflicts).toHaveLength(1);
	});

	it("ignores a rule that names a kind which is not registered", () => {
		const m = matrixOf([
			["t/decision", {}],
			["t/todo", { inside: { allow: ["t/absent"] } }],
		]);
		expect(m.allows("t/todo", "t/decision")).toBe(false);
		expect(m.conflicts).toEqual([]);
	});

	it("merges the rules of two contributions that share a kind", () => {
		const m = buildNestingMatrix([
			{
				kind: "t/todo",
				rules: { inside: { allow: [CORE_INTERNAL_KIND] } },
			},
			{
				kind: "t/todo",
				rules: { inside: { deny: [CORE_INTERNAL_KIND] } },
			},
			{
				kind: CORE_INTERNAL_KIND,
				rules: {},
			},
		]);
		expect(m.allows("t/todo", CORE_INTERNAL_KIND)).toBe(false);
		expect(m.conflicts).toHaveLength(1);
	});

	it("merges the contains lists of two contributions that share a kind", () => {
		const m = buildNestingMatrix([
			{ kind: "t/a", rules: { contains: { allow: ["t/b"] } } },
			{ kind: "t/a", rules: { contains: { deny: ["t/c"] } } },
			{ kind: "t/b", rules: {} },
			{ kind: "t/c", rules: {} },
		]);
		expect(m.allows("t/b", "t/a")).toBe(true);
		expect(m.allows("t/c", "t/a")).toBe(false);
	});
});

describe("exemptions and forbidden pairs", () => {
	it("exempts an internal scope inside an internal scope (a redundant marker)", () => {
		expect(isNestingExempt(CORE_INTERNAL_KIND, CORE_INTERNAL_KIND)).toBe(true);
		expect(isForbidden(v1, CORE_INTERNAL_KIND, CORE_INTERNAL_KIND)).toBe(false);
	});

	it("forbids what the matrix does not allow, and nothing it allows", () => {
		expect(isForbidden(v1, "t/decision", "t/todo")).toBe(true);
		expect(isForbidden(v1, "t/todo", CORE_INTERNAL_KIND)).toBe(false);
		expect(isNestingExempt("t/todo", CORE_INTERNAL_KIND)).toBe(false);
	});
});

describe("the insert check", () => {
	it("allows an insertion where no enclosing kind forbids it", () => {
		expect(insertCheck(v1, [CORE_INTERNAL_KIND], "t/todo")).toEqual({
			allowed: true,
		});
	});

	it("names the enclosing kind that forbids the insertion", () => {
		expect(insertCheck(v1, ["t/todo", "t/decision"], "t/decision")).toEqual({
			allowed: false,
			outer: "t/decision",
		});
	});

	it("allows an insertion with no enclosing custom kind", () => {
		expect(insertCheck(v1, [], "t/decision")).toEqual({ allowed: true });
	});
});

describe("the refusal of an edit", () => {
	it("names the pair of the error", () => {
		const error = new NestingRefusedError("t/decision", "t/todo");
		expect(error.message).toBe("t/decision may not be inside t/todo");
		expect(error.name).toBe("NestingRefusedError");
		expect(error.inner).toBe("t/decision");
		expect(error.outer).toBe("t/todo");
	});

	it("refuses a pair that occurs more often after the edit than before", () => {
		const violation = { node: {} as NestingNode, inner: "t/a", outer: "t/b" };
		expect(newViolation([], [violation])).toEqual({
			inner: "t/a",
			outer: "t/b",
		});
		expect(newViolation([violation], [violation, violation])).toEqual({
			inner: "t/a",
			outer: "t/b",
		});
	});

	it("keeps a violation the text already had", () => {
		const violation = { node: {} as NestingNode, inner: "t/a", outer: "t/b" };
		expect(newViolation([violation, violation], [violation])).toBeUndefined();
		expect(newViolation([], [])).toBeUndefined();
	});
});

/** The violations of a text, as `inner in outer` pairs. */
function violationsOf(text: string): string[] {
	const tree = parse(text, registry.parseOptions);
	return nestingViolations(
		tree.children as unknown as NestingNode[],
		registry,
	).map((violation) => `${violation.inner} in ${violation.outer}`);
}

describe("the walk over a parsed protocol", () => {
	it.each([
		[
			"a decision inside a todo",
			"````todo\n---\ntitle: a\n---\n```decision\n---\nk: 1\n---\n```\n````\n",
			[`${DECISION} in ${TODO}`],
		],
		[
			"a decision inside a decision",
			"````decision\n---\nk: 1\n---\n```decision\n---\nk: 2\n---\n```\n````\n",
			[`${DECISION} in ${DECISION}`],
		],
		[
			"a decision inside an internal part",
			"````internal\n---\ntitle: Private\n---\n```decision\n---\nk: 1\n---\n```\n````\n",
			[`${DECISION} in ${CORE_INTERNAL_KIND}`],
		],
		[
			"a todo inside an internal part (allowed)",
			"````internal\n---\ntitle: Private\n---\n```todo\n---\ntitle: a\n---\n```\n````\n",
			[],
		],
		[
			"a todo inside a todo (sub-tasks are forbidden in v1)",
			"````todo\n---\ntitle: a\n---\n```todo\n---\ntitle: b\n---\n```\n````\n",
			[`${TODO} in ${TODO}`],
		],
		[
			"an internal part inside a decision",
			"````decision\n---\nk: 1\n---\n```internal\n---\ntitle: P\n---\nx\n```\n````\n",
			[`${CORE_INTERNAL_KIND} in ${DECISION}`],
		],
		[
			"an internal part inside a todo",
			"````todo\n---\ntitle: a\n---\n```internal\n---\ntitle: P\n---\nx\n```\n````\n",
			[`${CORE_INTERNAL_KIND} in ${TODO}`],
		],
		[
			"an internal part inside an internal part (a redundant marker, exempt)",
			"````internal\n---\ntitle: P\n---\n```internal\n---\ntitle: Q\n---\nx\n```\n````\n",
			[],
		],
		[
			"a task line inside a decision",
			"````decision\n---\nk: 1\n---\n- [ ] Item\n````\n",
			[`${TODO} in ${DECISION}`],
		],
		[
			"a plain list item inside a decision (containers never restrict)",
			"````decision\n---\nk: 1\n---\n- plain\n````\n",
			[],
		],
		[
			"a flagged task line inside a todo: internal and todo, both forbidden",
			"````todo\n---\ntitle: a\n---\n- [ ] Item {internal}\n````\n",
			[`${CORE_INTERNAL_KIND} in ${TODO}`, `${TODO} in ${TODO}`],
		],
		[
			"a decision inside a heading scope (the siblings after a flagged heading)",
			"## Private {internal}\n\n````decision\n---\nk: 1\n---\n````\n",
			[`${DECISION} in ${CORE_INTERNAL_KIND}`],
		],
		[
			"a task line in a heading scope is allowed, and one after the scope is not covered",
			"## Private {internal}\n\n- [ ] Item\n\n## Public\n\n- [ ] Later\n",
			[],
		],
	])("%s", (_name, text, expected) => {
		expect(violationsOf(text)).toEqual(expected);
	});
});

describe("the kinds of a node", () => {
	it("reads no kind for a node without a registration, a kind, or a status owner", () => {
		const none: NestingRegistry = {
			nesting: matrixOf([]),
			blockFor: () => undefined,
		};
		expect(
			kindsOfNode({ type: "block", lang: "unknown", children: [] }, none),
		).toEqual([]);
		expect(kindsOfNode({ type: "listItem", status: "open" }, none)).toEqual([]);
	});

	it("reads no kind from a registration that has no block type", () => {
		const bare: Registration = {
			pluginId: "test:bare",
			contribution: {
				identity: { namespace: "B", assign: async () => undefined },
			},
		};
		expect(kindOf(bare)).toBeUndefined();
		const odd: NestingRegistry = {
			nesting: matrixOf([]),
			blockFor: () => bare,
			taskLineOwner: bare,
		};
		expect(kindsOfNode({ type: "block", lang: "x" }, odd)).toEqual([]);
		expect(kindsOfNode({ type: "listItem", status: "open" }, odd)).toEqual([]);
	});

	it("reads the kind of a registered block type and of its task lines", () => {
		expect(kindsOfNode({ type: "block", lang: "todo" }, registry)).toEqual([
			TODO,
		]);
		expect(kindsOfNode({ type: "listItem", status: "open" }, registry)).toEqual(
			[TODO],
		);
		expect(kindsOfNode({ type: "paragraph" }, registry)).toEqual([]);
	});
});
