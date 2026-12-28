/*
 * Which parts of the plugin contract the host really uses, read from the sources. A part that is typed in
 * the SDK and that nothing in the host consumes looks usable to a plugin author and does nothing, so
 * `tests/tooling/plugin-surface.test.ts` compares these lists with the contract.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(import.meta.dirname, "../..");
const SDK = join(ROOT, "packages/plugin-sdk/src");

/** The production sources below a folder, by extension; tests, generated files and test-only routes are left out. */
function sources(folder: string, extension: string): string[] {
	return readdirSync(join(ROOT, folder), {
		recursive: true,
		encoding: "utf8",
	})
		.filter(
			(file) =>
				file.endsWith(extension) &&
				!file.endsWith(".test.ts") &&
				!file.endsWith(".d.ts") &&
				!file.includes("generated/") &&
				!file.includes("(test)/"),
		)
		.map((file) => join(ROOT, folder, file));
}

const { config } = ts.readConfigFile(
	join(ROOT, "tsconfig.json"),
	ts.sys.readFile,
);
const { options } = ts.parseJsonConfigFileContent(config, ts.sys, ROOT);

const hostFiles = [
	...sources("src/lib", ".ts"),
	...sources("src/routes", ".ts"),
	join(ROOT, "src/hooks.server.ts"),
];
const sdkFiles = [
	join(SDK, "plugin/context.ts"),
	join(SDK, "runtime/hooks.ts"),
	join(SDK, "syntax/types.ts"),
];
const program = ts.createProgram([...hostFiles, ...sdkFiles], {
	...options,
	noEmit: true,
	skipLibCheck: true,
});
const checker = program.getTypeChecker();
const host = hostFiles.map((file) => program.getSourceFile(file)!);
const markup = sources("src", ".svelte")
	.map((file) => readFileSync(file, "utf8"))
	.join("\n");

function visit(node: ts.Node, see: (node: ts.Node) => void): void {
	see(node);
	node.forEachChild((child) => visit(child, see));
}

/** The declaration of an exported type or interface of an SDK file. */
function declared(file: string, name: string) {
	const found = program
		.getSourceFile(join(SDK, file))!
		.statements.find(
			(node): node is ts.InterfaceDeclaration | ts.TypeAliasDeclaration =>
				(ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) &&
				node.name.text === name,
		);
	if (!found) throw new Error(`${file} declares no ${name}`);
	return found;
}

/** Services that a guide describes as a whole, not call by call. */
const WHOLE = ["Logger", "SettingsHandle"];

/** Every member of a plugin's context by its path, such as `ctx.protocols.get`; a service counts by its calls. */
export function contextMembers(
	context: "ServerContext" | "ClientContext",
): string[] {
	const declaration = declared("plugin/context.ts", context);
	const typeOf = (member: ts.Symbol) =>
		checker.getTypeOfSymbolAtLocation(member, declaration);
	const isCall = (type: ts.Type) => type.getCallSignatures().length > 0;
	const isService = (type: ts.Type): boolean =>
		!isCall(type) &&
		!WHOLE.includes(type.symbol?.name) &&
		type.symbol?.declarations?.some((node) =>
			node.getSourceFile().fileName.startsWith(SDK),
		) === true &&
		type
			.getProperties()
			.some((member) => isCall(typeOf(member)) || isService(typeOf(member)));
	const pathsOf = (type: ts.Type, path: string): string[] =>
		type.getProperties().flatMap((member) => {
			const inner = typeOf(member);
			const name = `${path}.${member.name}`;
			return isService(inner) ? pathsOf(inner, name) : [name];
		});
	return pathsOf(checker.getTypeAtLocation(declaration), "ctx");
}

/** The members of a union of string literals; a template such as `block.actions:${string}` ends in `*`. */
export function unionMembers(file: string, name: string): string[] {
	const type = checker.getTypeAtLocation(declared(file, name));
	return (type.isUnion() ? type.types : [type]).map((part) =>
		part.isStringLiteral()
			? part.value
			: checker.typeToString(part).slice(1, -1).replace("${string}", "*"),
	);
}

/** The names of an interface's members. */
export function membersOf(file: string, name: string): string[] {
	const type = checker.getTypeAtLocation(declared(file, name));
	return checker.getPropertiesOfType(type).map((property) => property.name);
}

/** The members of an SDK interface that the host's code reads, by the declaration each use resolves to. */
export function readMembers(file: string, name: string): Set<string> {
	const owner = declared(file, name);
	const read = new Set<string>();
	const see = (symbol: ts.Symbol | undefined) => {
		for (const declaration of symbol?.declarations ?? []) {
			if (declaration.parent === owner) read.add(symbol!.name);
		}
	};
	for (const source of host) {
		visit(source, (node) => {
			if (ts.isPropertyAccessExpression(node)) {
				see(checker.getSymbolAtLocation(node.name));
			} else if (ts.isBindingElement(node)) {
				const key = node.propertyName ?? node.name;
				if (ts.isIdentifier(key)) {
					see(checker.getTypeAtLocation(node.parent).getProperty(key.text));
				}
			}
		});
	}
	return read;
}

/** Whether a name belongs to the app; the ones of a plugin are `<plugin id>/<name>`. */
const ofHost = (name: string) => !name.includes("/");

/** The slots the host's markup renders (`<Slot name=…>`); a computed end is written `*`. */
export function renderedSlots(): Set<string> {
	const names = markup.matchAll(/<Slot\s+name=(?:"([^"]+)"|\{`([^`]+)`\})/g);
	return new Set(
		[...names]
			.map(([, plain, template]) =>
				(plain ?? template!).replace(/\$\{[^}]+\}/, "*"),
			)
			.filter(ofHost),
	);
}

/** The components the host's markup offers for replacement (`<Replaceable key=…>`). */
export function replaceableComponents(): Set<string> {
	const keys = markup.matchAll(/<Replaceable\s+key="([^"]+)"/g);
	return new Set([...keys].map(([, key]) => key!).filter(ofHost));
}

/** Whether the host uses a member of the client runtime (`runtime.<member>`) outside the runtime itself. */
export function usesRuntime(member: string): boolean {
	const use = new RegExp(`runtime\\??\\s*\\.${member}\\b`);
	return (
		use.test(markup) ||
		sources("src/lib", ".ts").some(
			(file) =>
				!file.endsWith("plugin-runtime/client/runtime.ts") &&
				use.test(readFileSync(file, "utf8")),
		)
	);
}

/** Whether the layout that shows the plugins' navigation entries reads `member` of an entry. */
export function usesNavigation(member: string): boolean {
	const layout = readFileSync(
		join(ROOT, "src/routes/(app)/+layout.svelte"),
		"utf8",
	);
	return new RegExp(`\\bentry\\.${member}\\b`).test(layout);
}

/** The options of a `run` call that choose the mode; without them it runs the point's own mode. */
function modeOf(call: ts.CallExpression): "after" | "wrap" | "own" {
	const last = call.arguments.at(-1);
	if (last && ts.isObjectLiteralExpression(last) && call.arguments.length > 2) {
		const names = last.properties.map((property) => property.name?.getText());
		if (names.includes("tx")) return "after";
		if (names.includes("inner")) return "wrap";
	}
	return "own";
}

/** The core points the host fires, as `<point> <mode>`; `own` stands for a before, resolve or collect run. */
export function firedPoints(): Set<string> {
	const fired = new Set<string>();
	for (const source of host) {
		visit(source, (node) => {
			if (!ts.isCallExpression(node)) return;
			const callee = ts.isPropertyAccessExpression(node.expression)
				? node.expression.name.text
				: node.expression.getText();
			const point = node.arguments.find(ts.isStringLiteral)?.text;
			if (point === undefined) return;
			if (callee === "runBefore" || callee === "answers") {
				fired.add(`${point} own`);
			}
			if (callee === "run") fired.add(`${point} ${modeOf(node)}`);
			// The policy's deny-only check, and the enablement's event (`live.ts` runs it with its transaction).
			if (callee === "denies") fired.add(`${point} own`);
			if (callee === "hook") fired.add(`${point} after`);
			if (callee === "askPlugins") fired.add(`${point} own`);
		});
	}
	// The sign-in event is written by the database itself, with the session (a trigger).
	const migrations = readdirSync(join(ROOT, "drizzle"), {
		recursive: true,
		encoding: "utf8",
	}).filter((file) => file.endsWith(".sql"));
	for (const file of migrations) {
		const text = readFileSync(join(ROOT, "drizzle", file), "utf8");
		if (/INSERT INTO[^;]*event_outbox[^;]*'core:auth\.login'/.test(text)) {
			fired.add("auth.login after");
		}
	}
	return fired;
}

/** The kinds of system-level change to protocols (`protocolAccess`) that the host asks the declaration for. */
export function demandedAccess(): Set<string> {
	const demanded = new Set<string>();
	for (const file of host) {
		for (const [, right] of file.text.matchAll(/\bdemand\(\s*"(\w+)"/g)) {
			demanded.add(right!);
		}
	}
	return demanded;
}
