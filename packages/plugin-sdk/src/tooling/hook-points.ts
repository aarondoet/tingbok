/*
 * Finds the hook points a plugin declares but never fires, from its sources. Node-only.
 *
 * A plugin defines a point with `ctx.hooks.defineHook(name, schema)` (or through a helper of its own that
 * returns the same handle), keeps the handle in a variable or a property, and passes it to `ctx.hooks.run`.
 * A point counts as fired when its handle is used anywhere other than to register a handler on it. This
 * reads the code only: whether the line that fires is ever reached is for the plugin's tests to show.
 */
import ts from "typescript";

/** The type of the handle that `defineHook` returns (`HookPointRef` in the SDK's hooks module). */
const HANDLE_TYPE = "HookPointRef";

/** The methods of `ctx.hooks` that register a handler: a use as their first argument fires nothing. */
const REGISTERS = new Set(["before", "after", "wrap", "resolve", "collect"]);

/** Whether an expression's value is the handle of a hook point. */
function isHandle(checker: ts.TypeChecker, node: ts.Expression): boolean {
	const type = checker.getTypeAtLocation(node);
	return (type.aliasSymbol ?? type.getSymbol())?.name === HANDLE_TYPE;
}

/**
 * The variable or property that keeps the value of an expression, if one does. It is known by its
 * declaration: a property has another symbol in each type the object is widened to.
 */
function keeperOf(node: ts.Expression): ts.Declaration | undefined {
	const { parent } = node;
	return ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent)
		? parent
		: undefined;
}

/** Whether an identifier registers a handler on the point it names: `hooks.after(points.saved, …)`. */
function registersHandler(node: ts.Identifier): boolean {
	const value = ts.isPropertyAccessExpression(node.parent) ? node.parent : node;
	const { parent } = value;
	return (
		ts.isCallExpression(parent) &&
		parent.arguments[0] === value &&
		ts.isPropertyAccessExpression(parent.expression) &&
		REGISTERS.has(parent.expression.name.text)
	);
}

function visit(node: ts.Node, see: (node: ts.Node) => void): void {
	see(node);
	node.forEachChild((child) => visit(child, see));
}

/**
 * The names in `declared` whose points the sources under `folder` never fire: no handle is defined for the
 * name, or the handle is only used to register handlers.
 */
export function unfiredHookPoints(
	program: ts.Program,
	folder: string,
	declared: readonly string[],
): string[] {
	const checker = program.getTypeChecker();
	const sources = program
		.getSourceFiles()
		.filter(({ fileName }) => fileName.startsWith(`${folder}/`));
	const keepers = new Map<ts.Node, string>();
	const fired = new Set<string>();
	for (const source of sources) {
		visit(source, (node) => {
			if (!ts.isCallExpression(node)) return;
			const [name] = node.arguments;
			if (name === undefined || !ts.isStringLiteral(name)) return;
			if (!isHandle(checker, node)) return;
			const keeper = keeperOf(node);
			// A handle that is not kept is used on the spot.
			if (keeper === undefined) fired.add(name.text);
			else keepers.set(keeper, name.text);
		});
	}
	for (const source of sources) {
		visit(source, (node) => {
			if (!ts.isIdentifier(node)) return;
			const kept = checker.getSymbolAtLocation(node)?.valueDeclaration;
			const name = kept && keepers.get(kept);
			if (name === undefined || kept === node.parent) return;
			if (!registersHandler(node)) fired.add(name);
		});
	}
	return declared.filter((name) => !fired.has(name));
}
