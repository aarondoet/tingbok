/*
 * The `sdk:pack-smoke` job: packs the plugin SDK, checks the tarball's file list and
 * exports, and installs the tarball into a scratch copy of `tests/fixtures/external-plugin` outside
 * the workspace. There the copy is generated (`tingbok-plugin i18n`), type checked, and its tests run
 * against PostgreSQL (the `DB_*` variables), and every export is resolved as a plugin would. A plugin
 * written by the tarball's `tingbok-plugin new` is then installed, type checked and tested the same way. The
 * prototypes of planned plugins (`tests/fixtures/plugins/roadmap-*`) are type checked next to them.
 *
 *   node scripts/sdk-pack-smoke.ts <scratch-dir> <tarball-dir>
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	INSTALLED_ROADMAP_PLUGIN,
	ROADMAP_PLUGINS,
} from "../src/lib/plugin-runtime/build/sources.ts";

const REPOSITORY = fileURLToPath(new URL("..", import.meta.url));
const SDK = join(REPOSITORY, "packages/plugin-sdk");
const FIXTURE = join(REPOSITORY, "tests/fixtures/external-plugin");
/** Test tooling the scratch plugin needs besides the SDK's peers; versions as the workspace pins them. */
const TOOLING = [
	"svelte",
	"typescript",
	"vitest",
	"svelte-check",
	"@sveltejs/vite-plugin-svelte",
	"@types/node",
];

type PackedFile = { path: string };
type Manifest = {
	exports: Record<string, string | Record<string, string>>;
	peerDependencies?: Record<string, string>;
	peerDependenciesMeta?: Record<string, { optional?: boolean }>;
};

/** Every problem of a tarball's file list against the manifest's exports; none when the package is sound. */
export function tarballProblems(
	paths: readonly string[],
	manifest: Pick<Manifest, "exports">,
): string[] {
	const problems: string[] = [];
	const required = [
		"package.json",
		"index.js",
		"index.d.ts",
		"ui/theme.css",
		"ui/Button.svelte",
		"bin/tingbok-plugin.js",
		"i18n/runtime.js",
		"catalogue/m/ui_close.js",
		"testing/vite.js",
		"template/package.json",
		"template/manifest.ts",
		"template/client.ts",
		"template/tests/plugin.test.ts",
	];
	for (const path of required) {
		if (!paths.includes(path)) problems.push(`missing ${path}`);
	}
	for (const path of paths) {
		// The plugin template's own test is part of what `tingbok-plugin new` writes.
		if (/\.(test|example)\./.test(path) && !path.startsWith("template/"))
			problems.push(`test or example file ${path}`);
		if (
			/^(src|scripts|tests|messages)\//.test(path) ||
			path.startsWith("node_modules/")
		) {
			problems.push(`source file ${path} is in the tarball`);
		}
		// The plugin template ships its TypeScript sources for the plugin author to build.
		const template = path.startsWith("template/");
		if (/\.ts$/.test(path) && !path.endsWith(".d.ts") && !template) {
			problems.push(`TypeScript source ${path} is in the tarball`);
		}
	}
	// Without its declarations a module is `any` for a plugin, and the compiler does not say so.
	for (const path of paths) {
		if (/^(bin|catalogue|template)\//.test(path)) continue;
		const types = path.replace(/\.js$|(?<=\.svelte)$/, ".d.ts");
		if (types !== path && !paths.includes(types))
			problems.push(`no types for ${path}`);
	}
	for (const [key, target] of Object.entries(manifest.exports)) {
		for (const file of targetsOf(target)) {
			const path = file.replace(/^\.\//, "");
			if (!paths.includes(path))
				problems.push(`export ${key} points at missing ${path}`);
		}
	}
	return problems;
}

/** The files an export entry points at (a string, or the conditions of an object). */
function targetsOf(target: string | Record<string, string>): string[] {
	return typeof target === "string" ? [target] : Object.values(target);
}

/** The optional peers of the SDK with their ranges, as `npm install` takes them. */
export function optionalPeers({
	peerDependencies = {},
	peerDependenciesMeta = {},
}: Pick<Manifest, "peerDependencies" | "peerDependenciesMeta">): string[] {
	return Object.entries(peerDependencies)
		.filter(([name]) => peerDependenciesMeta[name]?.optional === true)
		.map(([name, range]) => `${name}@${range}`);
}

function run(
	command: string,
	args: readonly string[],
	cwd: string,
	env: NodeJS.ProcessEnv = {},
): void {
	const result = spawnSync(command, args, {
		cwd,
		stdio: "inherit",
		env: { ...process.env, ...env },
	});
	if (result.status !== 0) {
		throw new Error(
			`${command} ${args.join(" ")} failed in ${cwd} (exit ${result.status})`,
		);
	}
}

function fail(problems: readonly string[]): never {
	throw new Error(`sdk:pack-smoke failed:\n- ${problems.join("\n- ")}`);
}

export function main(scratchArg: string, tarballArg: string): void {
	const scratch = resolve(scratchArg);
	const tarballDir = resolve(tarballArg);
	if (scratch.startsWith(REPOSITORY)) {
		throw new Error(
			`the scratch plugin must be outside the workspace: ${scratch}`,
		);
	}
	if (!process.env.DB_HOST)
		throw new Error("DB_HOST and the other DB_* variables are required");

	run("npm", ["run", "build"], SDK);
	mkdirSync(tarballDir, { recursive: true });
	const [packed] = JSON.parse(
		execFileSync(
			"npm",
			["pack", "./dist", "--pack-destination", tarballDir, "--json"],
			{
				cwd: SDK,
				encoding: "utf8",
			},
		),
	) as [{ filename: string; files: PackedFile[] }];
	const tarball = join(tarballDir, packed.filename);
	const manifest = JSON.parse(
		readFileSync(join(SDK, "dist/package.json"), "utf8"),
	) as Manifest;
	const problems = tarballProblems(
		packed.files.map((file) => file.path),
		manifest,
	);
	if (problems.length > 0) fail(problems);
	console.log(
		`sdk:pack-smoke: ${packed.files.length} files in ${packed.filename}`,
	);

	rmSync(scratch, { recursive: true, force: true });
	cpSync(FIXTURE, scratch, { recursive: true });
	const root = JSON.parse(
		readFileSync(join(REPOSITORY, "package.json"), "utf8"),
	) as {
		devDependencies: Record<string, string>;
	};
	const pkgPath = join(scratch, "package.json");
	const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as Record<
		string,
		unknown
	>;
	const tooling = Object.fromEntries(
		TOOLING.map((name) => [name, root.devDependencies[name]]),
	);
	const missing = TOOLING.filter((name) => tooling[name] === undefined);
	if (missing.length > 0)
		fail([`the workspace does not pin ${missing.join(", ")}`]);
	writeFileSync(
		pkgPath,
		`${JSON.stringify({ ...pkg, devDependencies: tooling }, null, "\t")}\n`,
	);

	run("npm", ["install", "--no-audit", "--no-fund", tarball], scratch);
	run("npx", ["tingbok-plugin", "i18n"], scratch);
	run("npx", ["svelte-check", "--tsconfig", "./tsconfig.json"], scratch);
	run("npx", ["vitest", "run"], scratch);
	// Until here without the optional peers, which most plugins need none of. Some exports need them.
	run(
		"npm",
		["install", "--no-audit", "--no-fund", ...optionalPeers(manifest)],
		scratch,
	);
	resolveExports(scratch, manifest);
	checkPrototypes(scratch);
	checkTemplate(scratch, tarball);
	console.log("sdk:pack-smoke: passed");
}

/** Each prototype of a planned plugin type checks in the place of the scratch plugin, with what is installed there. */
function checkPrototypes(scratch: string): void {
	for (const path of [...ROADMAP_PLUGINS, INSTALLED_ROADMAP_PLUGIN]) {
		const folder = join(scratch, "prototypes", basename(path));
		cpSync(join(REPOSITORY, path), folder, {
			recursive: true,
			filter: (file) => !/i18n\.gen\./.test(file),
		});
		cpSync(join(scratch, "tsconfig.json"), join(folder, "tsconfig.json"));
		run("npx", ["tingbok-plugin", "i18n"], folder);
		run("npx", ["svelte-check", "--tsconfig", "./tsconfig.json"], folder);
	}
}

/**
 * The template as a plugin author gets it, written by the installed command next to the scratch plugin.
 * Its dependency on the release tarball, which does not exist for an unreleased version, is replaced by
 * the packed one.
 */
function checkTemplate(scratch: string, tarball: string): void {
	const parent = `${scratch}-template`;
	rmSync(parent, { recursive: true, force: true });
	mkdirSync(parent, { recursive: true });
	run(
		join(scratch, "node_modules/.bin/tingbok-plugin"),
		["new", "smoke:template"],
		parent,
	);
	const folder = join(parent, "template");
	const pkgPath = join(folder, "package.json");
	const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
		dependencies: Record<string, string>;
	};
	pkg.dependencies["@tingbok/plugin-sdk"] = `file:${tarball}`;
	writeFileSync(pkgPath, `${JSON.stringify(pkg, null, "\t")}\n`);
	run("npm", ["install", "--no-audit", "--no-fund"], folder);
	run("npm", ["run", "i18n"], folder);
	run("npm", ["run", "typecheck"], folder);
	run("npm", ["test"], folder);
}

/** Every export resolves to an existing file, and each one Node can load is imported. */
function resolveExports(scratch: string, manifest: Manifest): void {
	const installed = join(scratch, "node_modules/@tingbok/plugin-sdk");
	const problems: string[] = [];
	const loadable: string[] = [];
	for (const [key, target] of Object.entries(manifest.exports)) {
		for (const file of targetsOf(target)) {
			if (!existsSync(join(installed, file)))
				problems.push(`${key} → ${file} is not installed`);
		}
		const js = typeof target === "string" ? target : target.default;
		if (
			js.endsWith(".js") &&
			!readFileSync(join(installed, js), "utf8").includes('.svelte"')
		) {
			loadable.push(key);
		}
	}
	const probe = `
		const keys = ${JSON.stringify(loadable)};
		for (const key of keys) await import("@tingbok/plugin-sdk" + key.slice(1));
		console.log("loaded " + keys.length + " entries");
	`;
	run("node", ["--input-type=module", "-e", probe], scratch);
	if (problems.length > 0) fail(problems);
	console.log(
		`sdk:pack-smoke: ${Object.keys(manifest.exports).length} exports resolve`,
	);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const [scratch, tarballs] = process.argv.slice(2);
	if (!scratch || !tarballs)
		throw new Error("usage: sdk-pack-smoke.ts <scratch-dir> <tarball-dir>");
	main(scratch, tarballs);
}
