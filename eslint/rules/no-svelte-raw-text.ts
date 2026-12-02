import type { Rule } from "eslint";

/** Attributes whose value is shown to people or read by assistive technology. */
const TEXT_ATTRIBUTES = new Set([
	"alt",
	"title",
	"placeholder",
	"label",
	"aria-label",
	"aria-description",
	"aria-placeholder",
	"aria-roledescription",
	"aria-valuetext",
]);

const LETTER = /\p{L}/u;

/** Elements whose content is code, not markup. */
const RAW_CONTENT_PARENTS = new Set([
	"SvelteStyleElement",
	"SvelteScriptElement",
]);

/** The parts of the svelte-eslint-parser AST this rule reads. */
interface SvelteText {
	type: "SvelteText" | "SvelteLiteral";
	value: string;
	parent: { type: string };
}
interface Expression {
	type: string;
	value?: unknown;
	quasis?: { value: { cooked: string | null } }[];
}
interface SvelteMustacheTag {
	type: "SvelteMustacheTag";
	kind: "text" | "raw";
	expression: Expression;
	parent: { type: string };
}
interface SvelteAttribute {
	type: "SvelteAttribute";
	key: { name: string };
	value: (SvelteText | SvelteMustacheTag)[];
}

function stringValue(expression: Expression): string | undefined {
	if (expression.type === "Literal" && typeof expression.value === "string")
		return expression.value;
	if (expression.type === "TemplateLiteral") {
		return expression.quasis!.map((quasi) => quasi.value.cooked ?? "").join("");
	}
	return undefined;
}

const rule: Rule.RuleModule = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Disallow hard-coded user-facing text in Svelte markup; all text goes through messages.",
		},
		schema: [],
		messages: {
			rawText:
				"Hard-coded text in markup. Use a message instead (core messages live in messages/*.json).",
		},
	},
	create(context) {
		const report = (node: unknown) =>
			context.report({ node: node as Rule.Node, messageId: "rawText" });

		return {
			SvelteText(node: SvelteText) {
				if (RAW_CONTENT_PARENTS.has(node.parent.type)) return;
				if (LETTER.test(node.value)) report(node);
			},
			SvelteMustacheTag(node: SvelteMustacheTag) {
				if (node.parent.type === "SvelteAttribute") return;
				const text = stringValue(node.expression);
				if (text !== undefined && LETTER.test(text)) report(node);
			},
			SvelteAttribute(node: SvelteAttribute) {
				if (!TEXT_ATTRIBUTES.has(node.key.name)) return;
				for (const part of node.value) {
					const text =
						part.type === "SvelteMustacheTag"
							? stringValue(part.expression)
							: part.value;
					if (text !== undefined && LETTER.test(text)) report(part);
				}
			},
		} as unknown as Rule.RuleListener;
	},
};

export default rule;
