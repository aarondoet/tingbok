import type { Rule } from "eslint";
import type * as ESTree from "estree";

/** Names that hold a set or list of groups: `groups`, `ownerGroups`, `userGroups`, … */
const GROUPS = /(^g|G)roups$/;

function name(node: ESTree.Node): string | undefined {
	if (node.type === "Identifier") return node.name;
	if (
		node.type === "MemberExpression" &&
		!node.computed &&
		node.property.type === "Identifier"
	) {
		return node.property.name;
	}
	if (node.type === "CallExpression") return name(node.callee);
	return undefined;
}

function isLiteralString(node: ESTree.Node): boolean {
	return (
		(node.type === "Literal" && typeof node.value === "string") ||
		(node.type === "TemplateLiteral" && node.expressions.length === 0)
	);
}

/**
 * Bans looking at groups outside the permission policy: `groups.includes(…)`, `groups.has(…)`
 * (also on `groupsOf(…)` and any `…Groups`) and `hasGroup(…, "literal")`. Decisions go through
 * `can`, `filter` or `requirePermission()`.
 */
const rule: Rule.RuleModule = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Ban group checks outside the permission policy (`src/lib/server/permissions/`).",
		},
		schema: [],
		messages: {
			groupCheck:
				"Do not check groups directly: ask the policy (`can`, `filter` or `requirePermission()`).",
		},
	},
	create(context) {
		return {
			CallExpression(node) {
				const { callee } = node;
				if (
					callee.type === "MemberExpression" &&
					!callee.computed &&
					callee.property.type === "Identifier"
				) {
					const method = callee.property.name;
					const target = name(callee.object);
					if (
						(method === "includes" || method === "has") &&
						target !== undefined &&
						(GROUPS.test(target) || target === "groupsOf")
					) {
						context.report({ node, messageId: "groupCheck" });
						return;
					}
				}
				if (
					name(callee) === "hasGroup" &&
					node.arguments.some(isLiteralString)
				) {
					context.report({ node, messageId: "groupCheck" });
				}
			},
		};
	},
};

export default rule;
