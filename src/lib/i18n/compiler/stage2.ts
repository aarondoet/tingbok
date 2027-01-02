/**
 * Per-locale message loading (stage 2) for client builds: message modules keep only metadata
 * (which source defines them in which locale), and each output chunk gets one content-hashed file
 * per locale with its messages' bodies, loaded by a call the build appends to the chunk.
 */
import { createHash } from "node:crypto";
import type { CompiledDefinition } from "./compile.ts";

/** The message key of a generated module id (`…/generated/m/<key>.js`), if it is one. */
export function messageKeyOf(
	id: string,
	generatedDir: string,
): string | undefined {
	const prefix = `${generatedDir.replace(/\/$/, "")}/m/`;
	if (!id.startsWith(prefix) || !id.endsWith(".js")) return undefined;
	const key = id.slice(prefix.length, -".js".length);
	return /^[a-z][a-z0-9_]*$/.test(key) ? key : undefined;
}

/** A client message module: the definitions' places without their bodies. */
export function metadataModule(
	key: string,
	definitions: readonly CompiledDefinition[],
	runtimeImport: string,
): string {
	const refs = definitions.map(({ source, locale }) => [source, locale]);
	return `import { msg } from ${JSON.stringify(runtimeImport)};\nexport default /* @__PURE__ */ msg(${JSON.stringify(key)}, ${JSON.stringify(refs)});\n`;
}

export type Sidecar = { locale: string; fileName: string; source: string };

/** The per-locale files of a chunk's messages: every source's definitions in that locale. */
export function sidecars(
	keys: readonly string[],
	bodies: ReadonlyMap<string, readonly CompiledDefinition[]>,
	dir: string,
): Sidecar[] {
	const perLocale = new Map<string, string[]>();
	for (const key of [...keys].sort()) {
		const byLocale = new Map<string, string[]>();
		for (const { source, locale, code } of bodies.get(key) ?? []) {
			const list = byLocale.get(locale) ?? [];
			list.push(`[${source}, ${code}]`);
			byLocale.set(locale, list);
		}
		for (const [locale, list] of byLocale) {
			const entries = perLocale.get(locale) ?? [];
			entries.push(`${JSON.stringify(key)}: [${list.join(", ")}]`);
			perLocale.set(locale, entries);
		}
	}
	return [...perLocale]
		.sort(([a], [b]) => (a < b ? -1 : 1))
		.map(([locale, entries]) => {
			const source = `export default {\n\t${entries.join(",\n\t")}\n};\n`;
			const hash = createHash("sha256")
				.update(source)
				.digest("hex")
				.slice(0, 12);
			return { locale, fileName: `${dir}/${hash}.${locale}.js`, source };
		});
}

/** The definitions' places of a chunk's keys, as the server needs them. */
export function definitionRefs(
	keys: readonly string[],
	bodies: ReadonlyMap<string, readonly CompiledDefinition[]>,
): Record<string, [number, string][]> {
	return Object.fromEntries(
		[...keys]
			.sort()
			.map((key) => [
				key,
				(bodies.get(key) ?? []).map(
					({ source, locale }) => [source, locale] as [number, string],
				),
			]),
	);
}

/**
 * The statement appended to a chunk: loads the chunk's message files before the chunk finishes
 * evaluating, so its components render with their texts. `urls` are relative to the chunk. The
 * loader needs to know where messages are defined, not which ones: equal places are given once.
 */
export function loaderCall(
	urls: Readonly<Record<string, string>>,
	refs: Readonly<Record<string, readonly (readonly [number, string])[]>>,
): string {
	const files = Object.entries(urls)
		.map(
			([locale, url]) =>
				`${JSON.stringify(locale)}: new URL(${JSON.stringify(url)}, import.meta.url).href`,
		)
		.join(", ");
	const places = new Set(
		Object.values(refs).map((definitions) => JSON.stringify(definitions)),
	);
	return `\nawait globalThis[Symbol.for("tingbok.i18n.loadMessages")]({ ${files} }, [${[...places].join(",")}]);\n`;
}

/** The file in the server output that maps client chunks to their message files. */
export const SIDECAR_MANIFEST = "i18n-sidecars.json";

/** What the server needs to preload a chunk's message files. */
export type SidecarManifest = Record<
	string,
	{ files: Record<string, string>; keys: Record<string, [number, string][]> }
>;

/** The parts of an ESTree program the import rewrite reads. */
type AstNode = {
	type: string;
	start: number;
	end: number;
	[field: string]: unknown;
};

function walk(
	node: unknown,
	visit: (node: AstNode, parent: AstNode | undefined) => void,
	parent?: AstNode,
): void {
	if (Array.isArray(node)) {
		for (const child of node) walk(child, visit, parent);
	} else if (
		node &&
		typeof node === "object" &&
		typeof (node as AstNode).type === "string"
	) {
		visit(node as AstNode, parent);
		for (const [field, value] of Object.entries(node)) {
			if (field !== "type" && typeof value === "object")
				walk(value, visit, node as AstNode);
		}
	}
}

export type Edit = { start: number; end: number; text: string };

/** Names the module of each message that the object `m` of an imported module holds. */
export type MessageModules = (
	source: string,
) => ((key: string) => string) | undefined;

/**
 * Rewrites `m.<key>` to a direct import of that key's module, so a message lands in the chunk of
 * the code that uses it instead of one chunk shared by every page. `modulesOf` says which imported
 * modules export an `m` (the core messages, a plugin's `i18n.gen.js`). Returns no edits (the module
 * stays as it is) when the imported `m` is used any other way, for example passed as a whole.
 */
export function messageImportEdits(
	program: unknown,
	modulesOf: MessageModules,
): Edit[] {
	let moduleOf: ((key: string) => string) | undefined;
	let declaration: AstNode | undefined;
	let local: string | undefined;
	walk(program, (node) => {
		if (node.type !== "ImportDeclaration") return;
		const modules = modulesOf((node.source as { value: string }).value);
		if (!modules) return;
		const specifiers = node.specifiers as AstNode[];
		const m = specifiers.find(
			(s) =>
				s.type === "ImportSpecifier" &&
				(s.imported as { name: string }).name === "m",
		);
		if (m && specifiers.length === 1) {
			declaration = node;
			moduleOf = modules;
			local = (m.local as { name: string }).name;
		}
	});
	if (!declaration || !moduleOf) return [];
	const toModule = moduleOf;

	const keys = new Set<string>();
	const edits: Edit[] = [];
	let other = false;
	walk(program, (node, parent) => {
		if (node.type !== "Identifier" || node.name !== local) return;
		if (parent?.type === "ImportSpecifier") return;
		if (
			parent?.type === "MemberExpression" &&
			parent.object === node &&
			!parent.computed &&
			(parent.property as AstNode).type === "Identifier"
		) {
			const key = (parent.property as { name: string }).name;
			keys.add(key);
			edits.push({
				start: parent.start,
				end: parent.end,
				text: `__i18n_${key}`,
			});
			return;
		}
		// The property of `x.m` is not a use of the import.
		if (
			parent?.type === "MemberExpression" &&
			parent.property === node &&
			!parent.computed
		)
			return;
		other = true;
	});
	if (other) return [];
	const imports = [...keys]
		.sort()
		.map((key) => `import __i18n_${key} from ${JSON.stringify(toModule(key))};`)
		.join("\n");
	return [
		{ start: declaration.start, end: declaration.end, text: imports },
		...edits,
	];
}
