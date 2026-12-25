/*
 * `tingbok-build`: the image builder (the builder stage of the Dockerfile). It takes the
 * plugins as `--plugin <spec>` (repeatable), fetches each one into a scratch area outside the release
 * sources, installs its dependencies without scripts, checks it, writes the scratch copy's
 * `plugins.local.ts`, runs `npm run build` there and leaves the result as this folder's `build/`.
 *
 * Usage (in the image, from /app): tingbok-build --plugin github.com/acme/tingbok-budget@v1.2.0
 * The GitHub token is read from the BuildKit secret github_token (or GITHUB_TOKEN_FILE); it reaches git
 * only, never a command line or the log.
 */
import { execFile, spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs, promisify } from "node:util";
import { runnerImport } from "vite";
import { generateCore, formatDiagnostic } from "../src/lib/i18n/compiler/fs.ts";
import { messageResolver } from "../src/lib/plugin-runtime/build/message-resolver.ts";
import {
	messageSources,
	loadPluginFolders,
	type PluginFolder,
} from "../src/lib/plugin-runtime/build/sources.ts";
import {
	checkPlugin,
	type PluginSpec,
	type ResolvedSource,
	listRemoteRefs,
	lockfileOf,
	parseSpecifier,
	resolveRef,
} from "../src/lib/plugin-runtime/sources.ts";
import { linkNodeModules } from "../src/lib/plugin-runtime/scratch-modules.ts";
import { checkUpdate, commitDate } from "../src/lib/plugin-runtime/updates.ts";
import {
	GITHUB_TOKEN_SECRET,
	copiedIntoScratch,
	describeResolved,
	gitEnvironment,
	installArgs,
	parseBuildSpecs,
	PLUGIN_SOURCES_FILE,
	pluginSourcesJson,
	pluginsLocalSource,
	tokenFromSecret,
} from "../src/lib/plugin-runtime/builder.ts";
import { readPluginPackage } from "../packages/plugin-sdk/src/tooling/package.ts";
import { writePluginI18n } from "../packages/plugin-sdk/src/tooling/i18n.ts";
import type { PluginManifest } from "../packages/plugin-sdk/src/plugin/manifest.ts";

const execFileAsync = promisify(execFile);

/** The environment of a git or npm command: the build's environment plus the token's git settings. */
type CommandEnv = NodeJS.ProcessEnv;

async function git(
	args: readonly string[],
	env: CommandEnv,
	cwd?: string,
): Promise<string> {
	const { stdout } = await execFileAsync("git", [...args], {
		env,
		cwd,
		maxBuffer: 1 << 24,
	});
	return stdout;
}

/** Fails the build with one message per problem, each naming the plugin and the reason. */
function fail(message: string): never {
	throw new Error(message);
}

/** Fetches a git plugin at the commit its ref resolved to, into `dir`, and returns the plugin folder. */
async function fetchGit(
	spec: Extract<PluginSpec, { kind: "git" }>,
	resolved: ResolvedSource,
	dir: string,
	env: CommandEnv,
): Promise<string> {
	mkdirSync(dir, { recursive: true });
	await git(["-C", dir, "init", "-q"], env);
	await git(
		["-C", dir, "fetch", "-q", "--depth", "1", spec.url, resolved.commit],
		env,
	);
	await git(["-C", dir, "checkout", "-q", "--detach", "FETCH_HEAD"], env);
	return spec.subdir === undefined ? dir : join(dir, spec.subdir);
}

/**
 * Downloads an npm plugin's published package into `dir` and returns its folder. The package is
 * unpacked outside any `node_modules`, so that its sources are built like those of a git plugin.
 */
async function fetchNpm(
	spec: Extract<PluginSpec, { kind: "npm" }>,
	dir: string,
	env: CommandEnv,
): Promise<string> {
	const folder = join(dir, "package");
	mkdirSync(folder, { recursive: true });
	const target =
		spec.range === undefined ? spec.name : `${spec.name}@${spec.range}`;
	const { stdout } = await execFileAsync(
		"npm",
		["pack", target, "--ignore-scripts", "--json", "--pack-destination", dir],
		{ cwd: dir, env, maxBuffer: 1 << 24 },
	);
	const [packed] = JSON.parse(stdout) as [
		{ filename: string; version: string },
	];
	run(
		"tar",
		["-xzf", join(dir, packed.filename), "-C", folder, "--strip-components=1"],
		dir,
		env,
	);
	console.log(
		`${spec.text}: npm package ${spec.name} ${packed.version}, not reproducible unless the version is exact`,
	);
	return folder;
}

/** Runs a command and fails the build when it does not succeed. Output goes to the log. */
function run(
	command: string,
	args: readonly string[],
	cwd: string,
	env: CommandEnv,
): void {
	const result = spawnSync(command, [...args], { cwd, env, stdio: "inherit" });
	if (result.status !== 0)
		fail(`${command} ${args.join(" ")} failed in ${cwd}`);
}

/** Reads the dependencies a plugin declares in its package.json. */
function runtimeDependencies(folder: string): Record<string, string> {
	const json = JSON.parse(
		readFileSync(join(folder, "package.json"), "utf8"),
	) as {
		dependencies?: Record<string, string>;
	};
	return json.dependencies ?? {};
}

/**
 * `tingbok-build outdated --plugin <spec>…`: compares each pinned git ref with the newest release of its
 * repository. Nothing is cloned or installed. Exit code 0: every checked plugin is current;
 * 1: a newer release exists; 2: an error, such as an unreachable repository (it wins over 1).
 */
async function outdated(
	texts: readonly string[],
	gitEnv: CommandEnv,
): Promise<number> {
	if (texts.length === 0) {
		console.error("tingbok-build outdated: name at least one --plugin");
		return 2;
	}
	const scratch = mkdtempSync(join(tmpdir(), "tingbok-outdated-"));
	let code = 0;
	try {
		for (const [index, text] of texts.entries()) {
			try {
				const spec = parseSpecifier(text);
				if (spec.kind === "path") {
					console.log(`${text}: not checked (a folder on disk is not pinned)`);
					continue;
				}
				if (spec.kind === "npm") {
					console.log(
						`${text}: not checked (npm packages are not compared with git releases)`,
					);
					continue;
				}
				const refs = await listRemoteRefs(spec.url, (args) =>
					git(args, gitEnv),
				);
				const result = await checkUpdate(
					spec.ref,
					refs,
					(commit) =>
						commitDate(
							(args, cwd) => git(args, gitEnv, cwd),
							spec.url,
							commit,
							join(scratch, String(index)),
						),
					spec.subdir,
				);
				if (result.status === "not-checked") {
					console.log(`${text}: not checked (${result.reason})`);
					continue;
				}
				const released =
					result.released === undefined ? "" : ` (released ${result.released})`;
				if (result.status === "current") {
					console.log(
						`${text}: pinned ${result.pinned}, newest ${result.newest}${released}, up to date`,
					);
				} else {
					console.log(
						`${text}: pinned ${result.pinned}, newest ${result.newest}${released}, a newer release exists`,
					);
					code = Math.max(code, 1);
				}
			} catch (error) {
				console.error(`tingbok-build outdated: ${(error as Error).message}`);
				code = 2;
			}
		}
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
	return code;
}

async function main(): Promise<void> {
	const { values, positionals } = parseArgs({
		options: { plugin: { type: "string", multiple: true, default: [] } },
		allowPositionals: true,
		strict: true,
	});
	const root = process.cwd();
	const secretFile = process.env.GITHUB_TOKEN_FILE ?? GITHUB_TOKEN_SECRET;
	const token = tokenFromSecret(
		existsSync(secretFile) ? readFileSync(secretFile, "utf8") : undefined,
	);
	const gitEnv: CommandEnv = { ...process.env, ...gitEnvironment(token) };
	if (positionals.length === 1 && positionals[0] === "outdated") {
		process.exitCode = await outdated(values.plugin ?? [], gitEnv);
		return;
	}
	if (positionals.length > 0) {
		throw new Error(`unknown command ${positionals[0]}`);
	}
	const specs = parseBuildSpecs(values.plugin ?? []);

	const scratch = mkdtempSync(join(tmpdir(), "tingbok-build-"));
	try {
		const host = join(scratch, "host");
		cpSync(root, host, {
			recursive: true,
			filter: (path) => copiedIntoScratch(root, path),
		});
		linkNodeModules(join(root, "node_modules"), join(host, "node_modules"));

		// Fetch, install and read each plugin. They live in a hidden folder of the scratch host, so that
		// their imports of the SDK resolve through the host's node_modules.
		const built: {
			spec: PluginSpec;
			folder: PluginFolder;
			resolved: ResolvedSource | undefined;
		}[] = [];
		for (const [index, spec] of specs.entries()) {
			const dir = join(host, ".plugins", String(index));
			let pluginDir: string;
			let resolved: ResolvedSource | undefined;
			if (spec.kind === "git") {
				const refs = await listRemoteRefs(spec.url, (args) =>
					git(args, gitEnv),
				);
				resolved = resolveRef(refs, spec.ref, spec.subdir);
				pluginDir = await fetchGit(spec, resolved, dir, gitEnv);
				console.log(describeResolved(spec, resolved));
			} else if (spec.kind === "npm") {
				pluginDir = await fetchNpm(spec, dir, gitEnv);
			} else fail(`plugin ${spec.text}: ${spec.kind} specifiers are not built`);
			const pkg = readPluginPackage(pluginDir);
			const lockfile = lockfileOf(spec.kind);
			if (!existsSync(join(pluginDir, lockfile.file))) {
				fail(`plugin ${pkg.id} (${spec.text}): ${lockfile.missing}`);
			}
			run("npm", installArgs(spec), pluginDir, gitEnv);
			built.push({
				spec,
				folder: loadPluginFolders(host, [relative(host, pluginDir)])[0]!,
				resolved,
			});
		}

		// The manifests are evaluated the way the build evaluates them; the checks name each plugin.
		if (built.length > 0) {
			const sdkVersion = (
				JSON.parse(
					readFileSync(join(host, "packages/plugin-sdk/package.json"), "utf8"),
				) as { version: string }
			).version;
			const folders = built.map((item) => item.folder);
			const compiled = generateCore(host, {
				extraSources: messageSources(folders, process.env),
			});
			const errors = compiled.diagnostics.filter((d) => d.level === "error");
			if (errors.length > 0)
				fail(errors.map((d) => formatDiagnostic(d, host)).join("\n"));
			const runner = {
				root: host,
				configFile: false as const,
				logLevel: "silent" as const,
				plugins: [messageResolver(() => host)],
			};
			const problems: string[] = [];
			for (const { spec, folder, resolved } of built) {
				writePluginI18n(folder.dir);
				const { module } = await runnerImport<{ default: PluginManifest }>(
					folder.manifest,
					runner,
				);
				problems.push(
					...checkPlugin({
						spec: spec.text,
						id: folder.id,
						version: module.default.version,
						apiVersion: module.default.apiVersion,
						tag: resolved?.kind === "tag" ? resolved : undefined,
						sdkVersion,
						hasLockfile: existsSync(
							join(folder.dir, lockfileOf(spec.kind).file),
						),
						dependencies: runtimeDependencies(folder.dir),
					}),
				);
			}
			if (problems.length > 0) fail(problems.join("\n"));
		}

		writeFileSync(
			join(host, "plugins.local.ts"),
			pluginsLocalSource(built.map((item) => relative(host, item.folder.dir))),
		);
		run("npm", ["run", "build"], host, process.env);
		writeFileSync(
			join(host, "build", PLUGIN_SOURCES_FILE),
			pluginSourcesJson(
				built.map(({ spec, resolved }) => ({ spec, resolved })),
			),
		);

		rmSync(join(root, "build"), { recursive: true, force: true });
		cpSync(join(host, "build"), join(root, "build"), { recursive: true });
		console.log(
			`tingbok-build: ${specs.length} plugin(s) built into ${resolve(root, "build")}`,
		);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

main().catch((error: unknown) => {
	console.error(`tingbok-build: ${(error as Error).message}`);
	process.exitCode = 1;
});
