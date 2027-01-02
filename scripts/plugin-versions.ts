/*
 * The public-API snapshots of the plugins and the `plugin-versions` CI job.
 *
 * For each plugin folder it evaluates the manifest and the server entry through Vite's module runner
 * (as the build does), generates `api.snapshot.json` (`packages/plugin-sdk/src/tooling/api-generate.ts`)
 * and checks two things:
 *   1. the committed snapshot equals the generated one, so an API change is always written down;
 *   2. the version follows the snapshot of the base commit: a removal or change needs a major bump,
 *      an addition a minor bump, and the version never goes down (`checkApiVersion`).
 * It also warns of a hook point that the manifest declares and the plugin's code never fires.
 *
 * Usage: `node scripts/plugin-versions.ts` checks the built-ins of `plugins.config.ts` against `BASE`
 * (default `origin/master`); `node scripts/plugin-versions.ts --write` writes their snapshots (`npm run plugin:api`).
 * With `--plugin <folder>` (a plugin outside this repository) the base is a commit of the plugin's own
 * repository: `BASE`, by default its newest release tag `vX.Y.Z`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { type Plugin, runnerImport } from "vite";
import { plugins } from "../plugins.config.ts";
import {
	type ApiSnapshot,
	checkApiVersion,
	formatSnapshot,
	isCurrentSnapshot,
	parseSnapshot,
} from "../packages/plugin-sdk/src/tooling/api-snapshot.ts";
import {
	generateApiSnapshot,
	SNAPSHOT_COMPILER_OPTIONS,
	type SetupEntry,
} from "../packages/plugin-sdk/src/tooling/api-generate.ts";
import { unfiredHookPoints } from "../packages/plugin-sdk/src/tooling/hook-points.ts";
import { unrenderedParts } from "../packages/plugin-sdk/src/tooling/surface.ts";
import type { PluginManifest } from "../packages/plugin-sdk/src/plugin/manifest.ts";
import { satisfiesRange } from "../packages/plugin-sdk/src/plugin/version.ts";
import { writePluginI18n } from "../packages/plugin-sdk/src/tooling/i18n.ts";
import { formatDiagnostic, generateCore } from "../src/lib/i18n/compiler/fs.ts";
import { messageResolver } from "../src/lib/plugin-runtime/build/message-resolver.ts";
import {
	loadPluginFolders,
	messageSources,
	pluginEntries,
	type PluginFolder,
} from "../src/lib/plugin-runtime/build/sources.ts";
import {
	newestReleaseTag,
	parseLsRemote,
} from "../src/lib/plugin-runtime/sources.ts";

/** The options of the module runner the build uses. */
type RunnerOptions = NonNullable<Parameters<typeof runnerImport>[1]>;

/**
 * Empty components in place of the `.svelte` files that a server entry reaches, for example through
 * `@tingbok/plugin-sdk/i18n`. Nothing is rendered here, so they need not be compiled.
 */
const componentStandIns = (): Plugin => ({
	name: "tingbok:component-stand-ins",
	enforce: "pre",
	load: (id) =>
		id.endsWith(".svelte") ? "export default () => {};" : undefined,
});

/** The default export of a module, evaluated through the module runner. */
async function defaultExport<T>(
	file: string,
	runner: RunnerOptions,
): Promise<T> {
	const { module } = await runnerImport<{ default: T }>(file, runner);
	return module.default;
}

/** The snapshot's file name, in each plugin's folder. */
export const SNAPSHOT_FILE = "api.snapshot.json";

export type PluginCheck = {
	/** The plugin's id, or its folder when the manifest could not be read. */
	id: string;
	ok: boolean;
	/** Why the plugin fails, one line each; the verdict line is first when it passes. */
	messages: string[];
};

export type PluginChecksOptions = {
	root: string;
	/** The plugin entries, relative to `root` (folders or npm package names). */
	entries: readonly string[];
	/**
	 * The base commit whose snapshots the versions are compared with: of `root` for the built-ins, of
	 * the plugin's own repository with `external`, where it defaults to the newest release tag.
	 */
	base: string | undefined;
	/** Writes the snapshots instead of checking them. */
	write: boolean;
	/**
	 * Checks plugin folders outside the built-ins (`check --host`): their messages are compiled into
	 * the host's generated catalogue first, because the host has no other place for them, and their
	 * `apiVersion` must admit `sdkVersion`, the host's SDK version.
	 */
	external?: { sdkVersion: string };
	/**
	 * How a plugin is released, when its version is raised by the release step and not in the change itself
	 * (the official plugins): the tag to compare with (none before the first release), and the version the
	 * pending changesets lead to, which has to be high enough.
	 */
	release?: (folder: PluginFolder) => {
		tag: string | undefined;
		next: (version: string) => string;
	};
};

/** The output of a git command run in `cwd`, or `undefined` when it fails. */
function tryGit(cwd: string, args: readonly string[]): string | undefined {
	try {
		return execFileSync("git", [...args], {
			cwd,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
		});
	} catch {
		return undefined;
	}
}

/** Throws unless `base` names a commit of the repository at `cwd`. */
function requireCommit(cwd: string, base: string): void {
	const args = ["rev-parse", "--verify", "--quiet", `${base}^{commit}`];
	if (tryGit(cwd, args) === undefined) {
		throw new Error(
			`the base commit ${base} is not available: check out with the full history (fetch-depth 0) or set BASE`,
		);
	}
}

/**
 * The newest release tag of the plugin in `dir`, or `undefined` (also without a repository): the tags of
 * its folder in the repository (`<subdir>/vX.Y.Z`), or failing that those of the repository.
 */
function releaseTagOf(dir: string): string | undefined {
	const refs = tryGit(dir, ["show-ref", "--tags", "--dereference"]);
	const prefix = tryGit(dir, ["rev-parse", "--show-prefix"])?.trim();
	return newestReleaseTag(
		parseLsRemote(refs ?? ""),
		prefix ? prefix.replace(/\/$/, "") : undefined,
	)?.tag;
}

/**
 * The snapshot at the base commit, or `undefined` when the file did not exist there (a new plugin).
 * `path` is relative to `cwd`.
 */
function snapshotAtBase(
	cwd: string,
	base: string,
	path: string,
): ApiSnapshot | undefined {
	const text = tryGit(cwd, ["show", `${base}:./${path}`]);
	return text === undefined ? undefined : parseSnapshot(text);
}

/** Checks (or with `write`, writes) the snapshot of every plugin entry; the base commit must exist. */
export async function runPluginChecks({
	root,
	entries,
	base,
	write,
	external,
	release,
}: PluginChecksOptions): Promise<PluginCheck[]> {
	const folders = loadPluginFolders(root, entries);
	if (folders.length === 0) return [];
	if (!write) {
		if (!external) requireCommit(root, base!);
		else if (base !== undefined) {
			for (const folder of folders) requireCommit(folder.dir, base);
		}
	}
	for (const folder of folders) writePluginI18n(folder.dir);
	if (external) {
		const compiled = generateCore(root, {
			extraSources: messageSources(folders, {}),
		});
		const errors = compiled.diagnostics.filter((d) => d.level === "error");
		if (errors.length > 0) {
			throw new Error(errors.map((d) => formatDiagnostic(d, root)).join("\n"));
		}
	}

	const runner: RunnerOptions = {
		root,
		configFile: false as const,
		logLevel: "silent" as const,
		plugins: [componentStandIns(), messageResolver(() => root)],
	};
	const programOver = (over: readonly PluginFolder[], old?: ts.Program) =>
		ts.createProgram(
			over.flatMap((folder) =>
				[folder.server, folder.client].filter(
					(file): file is string => file !== undefined,
				),
			),
			SNAPSHOT_COMPILER_OPTIONS,
			undefined,
			old,
		);
	// Plugins outside the host know nothing of each other. In one program, the exports that one of them declares
	// would show up in the API of the others.
	let program = programOver(external ? [] : folders);
	const results: PluginCheck[] = [];
	for (const folder of folders) {
		if (external) program = programOver([folder], program);
		const manifest = await defaultExport<PluginManifest>(
			folder.manifest,
			runner,
		);
		const server = folder.server
			? {
					file: folder.server,
					entry: await defaultExport<SetupEntry>(folder.server, runner),
				}
			: undefined;
		const snapshot = await generateApiSnapshot({
			manifest,
			server,
			client: folder.client ? { file: folder.client } : undefined,
			program,
		});
		const text = formatSnapshot(snapshot);
		const file = join(folder.dir, SNAPSHOT_FILE);
		const shown = relative(root, file);
		if (write) {
			writeFileSync(file, text);
			results.push({ id: snapshot.id, ok: true, messages: [`wrote ${shown}`] });
			continue;
		}
		const messages: string[] = [];
		let ok = true;
		const committed = existsSync(file) ? readFileSync(file, "utf8") : undefined;
		// A plugin outside the host is compared with its own repository, and says with what.
		const released = release?.(folder);
		const from = released
			? released.tag
			: external
				? (base ?? releaseTagOf(folder.dir))
				: base;
		if (external) {
			messages.push(
				from === undefined
					? "no release tag vX.Y.Z to compare the version with"
					: `compared with ${from}`,
			);
		}
		if (!isCurrentSnapshot(committed, snapshot)) {
			const command = external
				? release
					? "npm run official:api"
					: `node scripts/plugin-versions.ts --plugin ${folder.dir} --write in the host`
				: "npm run plugin:api";
			messages.push(
				`${shown} is missing or out of date: run ${command} and commit it`,
			);
			ok = false;
		}
		const previous =
			from === undefined
				? undefined
				: external
					? snapshotAtBase(folder.dir, from, SNAPSHOT_FILE)
					: snapshotAtBase(root, from, shown);
		const check = checkApiVersion(previous, {
			...snapshot,
			version: released?.next(snapshot.version) ?? snapshot.version,
		});
		messages.push(check.message);
		// A warning never fails the check: it tells the author a removal skipped the deprecation notice.
		for (const warning of check.warnings) messages.push(`warning: ${warning}`);
		if (!check.ok) ok = false;
		const points = (manifest.hookPoints ?? []).map((point) => point.name);
		for (const name of unfiredHookPoints(program, folder.dir, points)) {
			messages.push(
				`warning: the hook point ${name} is declared, but nothing fires it`,
			);
		}
		for (const part of unrenderedParts(manifest, folder.dir)) {
			messages.push(`warning: the ${part} is declared, but nothing renders it`);
		}
		if (external) {
			const { sdkVersion } = external;
			const admitted = satisfiesRange(sdkVersion, manifest.apiVersion);
			messages.push(
				admitted
					? `apiVersion ${manifest.apiVersion} admits the host SDK ${sdkVersion}`
					: `apiVersion ${manifest.apiVersion} does not admit the host SDK ${sdkVersion}`,
			);
			if (!admitted) ok = false;
		}
		results.push({ id: snapshot.id, ok, messages });
	}
	return results;
}

if (import.meta.main) {
	const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
	const argv = process.argv.slice(2);
	const write = argv.includes("--write");
	// `--plugin <folder>` (repeatable) checks plugin folders outside the built-ins, as `tingbok-plugin check --host` does.
	const folders = argv.flatMap((arg, i) =>
		arg === "--plugin" && argv[i + 1] !== undefined
			? [resolve(argv[i + 1]!)]
			: [],
	);
	const external = folders.length > 0;
	const base = process.env.BASE ?? (external ? undefined : "origin/master");
	try {
		const results = await runPluginChecks({
			root,
			entries: external ? folders : pluginEntries(plugins, {}),
			base,
			write,
			external: external
				? {
						sdkVersion: (
							JSON.parse(
								readFileSync(
									join(root, "packages/plugin-sdk/package.json"),
									"utf8",
								),
							) as { version: string }
						).version,
					}
				: undefined,
		});
		if (results.length === 0) {
			console.log("plugin-versions: no built-in plugins to check");
		}
		for (const result of results) {
			for (const message of result.messages) {
				(result.ok ? console.log : console.error)(
					`plugin-versions: ${result.ok ? "ok" : "FAIL"} ${message}`,
				);
			}
		}
		if (results.some((result) => !result.ok)) process.exit(1);
	} catch (error) {
		console.error(`plugin-versions: ${(error as Error).message}`);
		process.exit(1);
	}
}
