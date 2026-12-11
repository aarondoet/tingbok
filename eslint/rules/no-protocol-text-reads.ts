import type { Rule } from "eslint";
import type * as ESTree from "estree";

/** The tables and columns that hold protocol text. */
const TABLE_NAMES = new Set(["documentState", "documentVersion"]);
const COLUMN_NAMES = new Set(["publishedMarkdown", "publishedMarkdownPublic"]);
const SQL_NAMES = /\b(document_state|document_version|published_markdown)\b/;

/**
 * Bans every way of reaching the text tables and columns outside `src/lib/server/protocol-access/`:
 * importing `documentState` or `documentVersion`, `query.documentState` and the like, the
 * `published_markdown` columns, and raw SQL that names one of them. Protocol text leaves the server
 * only through `readProtocolText`, so the module that owns these tables is the only one that reads
 * them (confidentiality rule).
 */
const rule: Rule.RuleModule = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Ban reads of protocol text tables outside `src/lib/server/protocol-access/`.",
		},
		schema: [],
		messages: {
			protocolText:
				"Protocol text is read only in src/lib/server/protocol-access/ (use readProtocolText).",
		},
	},
	create(context) {
		const report = (node: ESTree.Node) =>
			context.report({ node, messageId: "protocolText" });
		return {
			ImportSpecifier(node) {
				const imported = node.imported;
				const name =
					imported.type === "Identifier" ? imported.name : imported.value;
				if (typeof name === "string" && TABLE_NAMES.has(name)) report(node);
			},
			Identifier(node) {
				// A reference to the table (an import is reported on its specifier, a property name is not a reference).
				if (!TABLE_NAMES.has(node.name)) return;
				const parent = node.parent;
				if (parent.type === "ImportSpecifier") return;
				if (
					parent.type === "MemberExpression" &&
					!parent.computed &&
					parent.property === node
				) {
					return;
				}
				if (parent.type === "Property" && parent.key === node) return;
				report(node);
			},
			MemberExpression(node) {
				if (
					!node.computed &&
					node.property.type === "Identifier" &&
					(TABLE_NAMES.has(node.property.name) ||
						COLUMN_NAMES.has(node.property.name))
				) {
					report(node);
				}
			},
			Literal(node) {
				if (typeof node.value === "string" && SQL_NAMES.test(node.value)) {
					report(node);
				}
			},
			TemplateElement(node) {
				if (SQL_NAMES.test(node.value.raw)) report(node);
			},
		};
	},
};

export default rule;
