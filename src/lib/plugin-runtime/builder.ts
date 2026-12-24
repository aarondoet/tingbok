/*
 * The pure parts of the image builder (`tingbok-build`): which specifiers it accepts, how
 * the GitHub token reaches git without appearing on a command line or in a log, what it writes into
 * the scratch copy's `plugins.local.ts`, which files the scratch copy takes, and how a resolved plugin
 * is reported. The command (scripts/tingbok-build.ts) does the input and output; nothing here does.
 */
import { Buffer } from "node:buffer";
import { relative, sep } from "node:path";
import type { PluginSpec, ResolvedSource } from "./sources.ts";
import { parseSpecifier } from "./sources.ts";

/** Where the BuildKit secret `github_token` is mounted (`--mount=type=secret,id=github_token`). */
export const GITHUB_TOKEN_SECRET = "/run/secrets/github_token";

/** The directories and files that are not copied into the scratch copy of the release sources. */
const NOT_COPIED = new Set(["node_modules", "build", ".git"]);

/**
 * Parses the `--plugin` values. A folder on disk (`path:`) is refused: the builder compiles only what it
 * can fetch and pin, and a folder is neither.
 */
export function parseBuildSpecs(texts: readonly string[]): PluginSpec[] {
	return texts.map((text) => {
		const spec = parseSpecifier(text);
		if (spec.kind === "path") {
			throw new Error(
				`plugin specifier "${text}": tingbok-build refuses path: specifiers, because a folder on disk cannot be pinned`,
			);
		}
		return spec;
	});
}

/** The GitHub token from the secret's contents; an empty file means no token. */
export function tokenFromSecret(
	contents: string | undefined,
): string | undefined {
	const token = contents?.trim() ?? "";
	return token === "" ? undefined : token;
}

/**
 * The environment of every git and npm command of the build. The token, when there is one, is sent as
 * an HTTP header to github.com only (a git configuration entry in the environment), so it never appears
 * in an argument list, in a remote URL or in the build log.
 */
export function gitEnvironment(
	token: string | undefined,
): Record<string, string> {
	if (token === undefined) return {};
	return {
		GIT_CONFIG_COUNT: "1",
		GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
		GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`,
	};
}

/**
 * The npm arguments that install a plugin's dependencies from its own lockfile, without scripts. In a
 * subdirectory, the repository around the plugin may be an npm workspace that lists it; npm would then
 * install the whole workspace from the repository's lockfile, so workspaces are switched off.
 */
export function installArgs(spec: PluginSpec): string[] {
	const args = ["ci", "--ignore-scripts", "--no-audit", "--no-fund"];
	return spec.kind === "git" && spec.subdir !== undefined
		? [...args, "--workspaces=false"]
		: args;
}

/**
 * The `plugins.local.ts` the builder writes into its scratch copy: one `path:` entry per plugin folder,
 * relative to the scratch root, in the order of the `--plugin` flags.
 */
export function pluginsLocalSource(paths: readonly string[]): string {
	const entries = paths.map((path) => `\t{ path: ${JSON.stringify(path)} },\n`);
	return `export default [\n${entries.join("")}];\n`;
}

/**
 * Whether a file of the release sources is copied into the scratch copy. `node_modules` is linked
 * rather than copied, and the release's `build/` is replaced by the scratch copy's output.
 */
export function copiedIntoScratch(root: string, path: string): boolean {
	const first = relative(root, path).split(sep)[0];
	return first === undefined || first === "" || !NOT_COPIED.has(first);
}

/**
 * What the build log says about a plugin: its specifier, what it resolved to and whether that is
 * reproducible. A branch is named as not reproducible, as the operator documentation promises.
 */
export function describeResolved(
	spec: PluginSpec,
	resolved: ResolvedSource,
): string {
	switch (resolved.kind) {
		case "tag":
			return `${spec.text}: tag ${resolved.tag} at commit ${resolved.commit}`;
		case "commit":
			return `${spec.text}: commit ${resolved.commit}`;
		case "branch":
			return `${spec.text}: branch ${resolved.branch} at commit ${resolved.commit} (not reproducible)`;
	}
}

/** The file the builder leaves in `build/` beside the plugins: what each plugin was pinned to. */
export const PLUGIN_SOURCES_FILE = "plugin-sources.json";

/** One plugin's pin as the running app reads it for the update check. */
export type PluginSourceRecord =
	| {
			source: "git";
			specifier: string;
			url: string;
			subdir: string | undefined;
			ref: string | undefined;
			tag: string | undefined;
			commit: string;
			reproducible: boolean;
	  }
	| {
			source: "npm";
			specifier: string;
			name: string;
			range: string | undefined;
	  };

/**
 * The content of `build/plugin-sources.json`: one record per plugin in the order of the `--plugin` flags.
 * A git plugin records the commit its ref resolved to; a branch is recorded as not reproducible.
 */
export function pluginSourcesJson(
	entries: readonly {
		spec: PluginSpec;
		resolved: ResolvedSource | undefined;
	}[],
): string {
	const plugins = entries.map(({ spec, resolved }): PluginSourceRecord => {
		if (spec.kind === "git" && resolved !== undefined) {
			return {
				source: "git",
				specifier: spec.text,
				url: spec.url,
				subdir: spec.subdir,
				ref: spec.ref,
				tag: resolved.kind === "tag" ? resolved.tag : undefined,
				commit: resolved.commit,
				reproducible: resolved.reproducible,
			};
		}
		if (spec.kind === "npm") {
			return {
				source: "npm",
				specifier: spec.text,
				name: spec.name,
				range: spec.range,
			};
		}
		throw new Error(`plugin ${spec.text}: no source record for ${spec.kind}`);
	});
	return `${JSON.stringify({ version: 1, plugins }, null, "\t")}\n`;
}
