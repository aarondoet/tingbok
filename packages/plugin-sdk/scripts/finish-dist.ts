/**
 * Finishes `dist/` after `svelte-package` has run, so that the folder is the published package:
 *
 * - removes the compiled tests and the `*.example.svelte` showcase components (decided in P1-4);
 * - rewrites relative `.ts` specifiers in the declaration files to `.js` (svelte-package does this
 *   for the JavaScript only);
 * - writes `dist/package.json`: the exports map points into `dist/`, the peers and the `files`
 *   whitelist come from the workspace manifest, and the `bin` entry is the generated wrapper below;
 * - writes the `bin` wrapper, `dist/bin/tingbok-plugin.js`;
 * - copies the plugin template to `dist/template`, which `tingbok-plugin new` writes out.
 *
 * The workspace manifest keeps its exports pointing at `src/`, so tests and tooling never need a
 * build; `npm run pack` packs `dist/`, not the workspace.
 */
import {
	cpSync,
	readFileSync,
	readdirSync,
	rmSync,
	mkdirSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGE_DIR = fileURLToPath(new URL("..", import.meta.url));
const DIST = join(PACKAGE_DIR, "dist");
const NOT_SHIPPED = /\.test\.(js|d\.ts)$|\.example\.svelte(\.d\.ts)?$/;
const RELATIVE_TS = /((?:from|import\()\s*")(\.{1,2}\/[^"]+)\.ts(")/g;

type Manifest = Record<string, unknown>;
type Exports = Record<string, string | Record<string, string>>;

/** Lists the files below `dir`, relative to it, with forward slashes. */
function walk(dir: string, base = dir): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		return entry.isDirectory()
			? walk(path, base)
			: [path.slice(base.length + 1)];
	});
}

/** Removes the test and example files and returns the removed paths. */
export function pruneNotShipped(root: string): string[] {
	const removed: string[] = [];
	for (const file of walk(root)) {
		if (NOT_SHIPPED.test(file)) {
			rmSync(join(root, file));
			removed.push(file);
		}
	}
	return removed;
}

/** Rewrites relative `.ts` specifiers in declaration files to `.js`; returns the number of files changed. */
export function rewriteDeclarationSpecifiers(root: string): number {
	let changed = 0;
	for (const file of walk(root).filter((f) => f.endsWith(".d.ts"))) {
		const path = join(root, file);
		const source = readFileSync(path, "utf8");
		const rewritten = source.replace(RELATIVE_TS, "$1$2.js$3");
		if (rewritten !== source) {
			writeFileSync(path, rewritten);
			changed += 1;
		}
	}
	return changed;
}

/** The dist path of one workspace export target (`./src/x.ts` becomes `./x.js`, and so on). */
function distTarget(source: string): string {
	return source.replace(/^\.\/src\//, "./");
}

/** The package.json exports map for `dist/`, derived from the workspace map. */
export function distExports(exports: Record<string, unknown>): Exports {
	const result: Exports = {};
	for (const [key, value] of Object.entries(exports)) {
		const source =
			typeof value === "string"
				? value
				: (value as Record<string, string>).default;
		if (!source) throw new Error(`export ${key} has no default target`);
		const target = distTarget(source);
		if (source.endsWith(".ts")) {
			const js = target.replace(/\.ts$/, ".js");
			result[key] = {
				types: target.replace(/\.ts$/, ".d.ts"),
				svelte: js,
				default: js,
			};
		} else {
			result[key] = target;
		}
	}
	return result;
}

export function distManifest(workspace: Manifest): Manifest {
	const {
		name,
		version,
		description,
		type,
		sideEffects,
		peerDependencies,
		peerDependenciesMeta,
	} = workspace as Record<
		string,
		Record<string, unknown> | string | string[] | undefined
	>;
	return {
		name,
		version,
		description,
		type,
		sideEffects,
		private: workspace.private,
		exports: distExports(workspace.exports as Record<string, unknown>),
		bin: { "tingbok-plugin": "./bin/tingbok-plugin.js" },
		files: ["**/*.js", "**/*.d.ts", "**/*.css", "**/*.svelte", "template/**"],
		peerDependencies,
		peerDependenciesMeta,
	};
}

const BIN = `#!/usr/bin/env node
import { main } from "../cli/index.js";

process.exitCode = main(process.argv.slice(2));
`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const workspace = JSON.parse(
		readFileSync(join(PACKAGE_DIR, "package.json"), "utf8"),
	) as Manifest;
	rmSync(join(PACKAGE_DIR, ".svelte-kit", "__package__"), {
		recursive: true,
		force: true,
	});
	const removed = pruneNotShipped(DIST);
	const rewritten = rewriteDeclarationSpecifiers(DIST);
	mkdirSync(join(DIST, "bin"), { recursive: true });
	writeFileSync(join(DIST, "bin", "tingbok-plugin.js"), BIN);
	// `tingbok-plugin new` writes this folder, so the package carries it as it is.
	cpSync(join(PACKAGE_DIR, "template"), join(DIST, "template"), {
		recursive: true,
		// `tingbok-plugin i18n` may have generated the template's message module in this checkout.
		filter: (source) => !/i18n\.gen\./.test(source),
	});
	writeFileSync(
		join(DIST, "package.json"),
		`${JSON.stringify(distManifest(workspace), null, "\t")}\n`,
	);
	console.log(
		`finish-dist: removed ${removed.length} test or example file(s), rewrote ${rewritten} declaration file(s)`,
	);
}
