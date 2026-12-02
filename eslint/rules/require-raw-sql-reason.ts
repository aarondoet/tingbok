import type { Rule } from "eslint";
import type * as ESTree from "estree";

interface Options {
	/** Template tags that produce raw SQL. */
	tags?: string[];
	/** Names of database handles whose `execute` runs raw SQL (`db.execute`, `ctx.db.execute`). */
	executors?: string[];
}

const REASON = /\braw-sql:[^\S\n]*\S/;

type Node = ESTree.Node & Rule.NodeParentExtension;

/** The statement or declaration that contains `node` (its own line is where a reason comment goes). */
function enclosingStatement(node: Node): Node {
	let current: Node = node;
	while (current.parent && !/(Statement|Declaration)$/.test(current.type)) {
		current = current.parent;
	}
	if (
		current.parent?.type === "ExportNamedDeclaration" ||
		current.parent?.type === "ExportDefaultDeclaration"
	) {
		return current.parent;
	}
	return current;
}

function handleName(node: ESTree.Node): string | undefined {
	if (node.type === "Identifier") return node.name;
	if (
		node.type === "MemberExpression" &&
		!node.computed &&
		node.property.type === "Identifier"
	) {
		return node.property.name;
	}
	return undefined;
}

const rule: Rule.RuleModule = {
	meta: {
		type: "suggestion",
		docs: {
			description:
				"Require a `// raw-sql: <reason>` comment on raw `sql` templates, `sql.raw` and `db.execute`.",
		},
		schema: [
			{
				type: "object",
				properties: {
					tags: { type: "array", items: { type: "string" } },
					executors: { type: "array", items: { type: "string" } },
				},
				additionalProperties: false,
			},
		],
		messages: {
			missingReason:
				"Raw SQL needs a `// raw-sql: <reason>` comment. Prefer `db.query`, then the query builder; raw SQL is the last resort.",
		},
	},
	create(context) {
		const options = (context.options[0] ?? {}) as Options;
		const tags = new Set(options.tags ?? ["sql"]);
		const executors = new Set(options.executors ?? ["db", "tx"]);
		const sourceCode = context.sourceCode;

		function hasReason(node: Node): boolean {
			const line = node.loc!.start.line;
			const candidates: ESTree.Comment[] = [
				...sourceCode.getCommentsBefore(node),
				...sourceCode.getCommentsBefore(enclosingStatement(node)),
				...sourceCode
					.getAllComments()
					.filter(
						(comment) =>
							comment.loc!.start.line === line ||
							comment.loc!.end.line === line,
					),
			];
			return candidates.some((comment) => REASON.test(comment.value));
		}

		function check(node: Node): void {
			if (!hasReason(node))
				context.report({ node, messageId: "missingReason" });
		}

		return {
			TaggedTemplateExpression(node) {
				if (node.tag.type === "Identifier" && tags.has(node.tag.name))
					check(node);
			},
			CallExpression(node) {
				const callee = node.callee;
				if (callee.type !== "MemberExpression" || callee.computed) return;
				if (callee.property.type !== "Identifier") return;
				const object = handleName(callee.object);
				if (object === undefined) return;
				if (callee.property.name === "raw" && tags.has(object)) check(node);
				if (callee.property.name === "execute" && executors.has(object))
					check(node);
			},
		};
	},
};

export default rule;
