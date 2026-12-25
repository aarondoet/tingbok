import * as v from "valibot";
import { describe, expect, expectTypeOf, it } from "vitest";
import { typeStub } from "../../../../tests/helpers/type-stub.ts";
import type {
	AccessChecker,
	NestingRules,
	NodeAccess,
	SyntaxContribution,
	SyntaxNode,
} from "./types.ts";

describe("syntax contribution types", () => {
	it("types NestingRules with allow and deny lists on both sides", () => {
		const rules: NestingRules = {
			inside: { allow: ["core/internal"], deny: ["builtin:motions/motion"] },
			contains: { allow: ["*"] },
		};
		expectTypeOf(rules.inside).toEqualTypeOf<
			{ allow?: string[]; deny?: string[] } | undefined
		>();
		// @ts-expect-error: only inside and contains exist
		const bad: NestingRules = { beside: {} };
		expect(bad).toBeDefined();
	});

	it("gives every node an access flag", () => {
		expectTypeOf<SyntaxNode["access"]>().toEqualTypeOf<NodeAccess>();
		expectTypeOf<NodeAccess>().toEqualTypeOf<"public" | "internal">();
	});

	it("checks internal reads through ctx.access.canReadInternal", () => {
		const access = typeStub<AccessChecker>();
		expectTypeOf(
			access.canReadInternal({ kind: "user", id: "u" }, "p"),
		).toEqualTypeOf<Promise<boolean>>();
	});

	it("checks edits through ctx.access.canEdit", () => {
		const access = typeStub<AccessChecker>();
		expectTypeOf(access.canEdit({ kind: "user", id: "u" }, "p")).toEqualTypeOf<
			Promise<boolean>
		>();
	});

	it("accepts a block type, shorthand, identity and lint rules", () => {
		const contribution: SyntaxContribution = {
			lang: "budget",
			body: "text",
			bare: "text",
			nesting: { inside: { allow: ["core/internal"] } },
			schema: v.object({ amount: v.number() }),
			lintRules: [
				{
					id: "myorg:budget/negative",
					level: "warn",
					check: (tree, ctx) => {
						expectTypeOf(tree.children).toEqualTypeOf<SyntaxNode[]>();
						expectTypeOf(ctx.protocol.id).toEqualTypeOf<string>();
						return [];
					},
				},
			],
			identity: { namespace: "B", assign: async () => "B-1" },
			abbreviation: { form: (data) => (data ? "fence" : "taskline") },
			transforms: [(tree) => void tree.children.length],
		};
		expect(contribution.lang).toBe("budget");
		const bad: SyntaxContribution = {
			// @ts-expect-error: levels are info, warn, error and critical
			lintRules: [{ id: "a:b/c", level: "fatal" }],
		};
		expect(bad).toBeDefined();
	});
});
