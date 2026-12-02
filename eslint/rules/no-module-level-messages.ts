import type { Rule } from "eslint";
import type * as ESTree from "estree";

/** Modules whose exports are messages: core's `m` namespace, a plugin's, or one message. */
const NAMESPACE_SOURCE =
	/(^|\/)i18n\/generated\/messages\.js$|(^|\/)i18n\.gen\.js$/;
const SINGLE_SOURCE = /^virtual:i18n\/m\//;

const FUNCTION = new Set([
	"FunctionDeclaration",
	"FunctionExpression",
	"ArrowFunctionExpression",
]);

type Node = ESTree.Node &
	Rule.NodeParentExtension & { range?: [number, number] };

interface SvelteScript {
	type: "SvelteScriptElement";
	range: [number, number];
	startTag: {
		attributes: {
			type: string;
			key?: { name: string };
			value?: { value?: string }[];
		}[];
	};
}

function isModuleScript(script: SvelteScript): boolean {
	return script.startTag.attributes.some(
		(a) =>
			a.key?.name === "module" ||
			(a.key?.name === "context" && a.value?.[0]?.value === "module"),
	);
}

/** Whether code at this node runs once per module (not per call, instance or render). */
function runsAtModuleLevel(node: Node): boolean {
	for (let n = node.parent as Node | null; n; n = n.parent as Node | null) {
		if (FUNCTION.has(n.type)) return false;
		if (n.type === "PropertyDefinition" && !n.static) return false;
	}
	return true;
}

const rule: Rule.RuleModule = {
	meta: {
		type: "problem",
		docs: {
			description:
				"Disallow calling messages at module level: the locale exists only per request (and per render).",
		},
		schema: [],
		messages: {
			moduleLevel:
				"Messages must not be called at module level, where no locale exists. Call them inside a function or component, or pass the message itself (`m.{{name}}`).",
		},
	},
	create(context) {
		const { sourceCode } = context;
		const isSvelte = context.filename.endsWith(".svelte");
		const moduleScripts = isSvelte
			? (sourceCode.ast.body as unknown as SvelteScript[]).filter(
					(n) => n.type === "SvelteScriptElement" && isModuleScript(n),
				)
			: [];

		const atModuleLevel = (node: Node) => {
			if (!runsAtModuleLevel(node)) return false;
			if (!isSvelte) return true;
			const [start] = node.range!;
			return moduleScripts.some(
				({ range }) => range[0] <= start && start < range[1],
			);
		};

		/** The call of a message reached from `node`: `node()`/`node.parts()`. */
		const callOf = (node: Node): Node | undefined => {
			let target = node;
			const parent = target.parent as Node;
			if (
				parent.type === "MemberExpression" &&
				parent.object === target &&
				!parent.computed &&
				(parent.property as ESTree.Identifier).name === "parts"
			) {
				target = parent;
			}
			const call = target.parent as Node;
			return call.type === "CallExpression" && call.callee === target
				? call
				: undefined;
		};

		const check = (call: Node | undefined, name: string) => {
			if (call && atModuleLevel(call)) {
				context.report({
					node: call,
					messageId: "moduleLevel",
					data: { name },
				});
			}
		};

		return {
			ImportDeclaration(node) {
				const source = String(node.source.value);
				const namespace = NAMESPACE_SOURCE.test(source);
				if (!namespace && !SINGLE_SOURCE.test(source)) return;
				for (const specifier of node.specifiers) {
					const single = specifier.type === "ImportDefaultSpecifier";
					const isM =
						specifier.type === "ImportSpecifier" &&
						(specifier.imported as ESTree.Identifier).name === "m";
					if (namespace ? !isM : !single) continue;
					for (const variable of sourceCode.getDeclaredVariables(specifier)) {
						for (const reference of variable.references) {
							const id = reference.identifier as Node;
							if (single) {
								check(callOf(id), source.slice("virtual:i18n/m/".length));
								continue;
							}
							const member = id.parent as Node;
							if (
								member.type === "MemberExpression" &&
								member.object === id &&
								!member.computed
							) {
								check(
									callOf(member),
									(member.property as ESTree.Identifier).name,
								);
							}
						}
					}
				}
			},
		};
	},
};

export default rule;
