/*
 * Builds the app with the official plugins as an operator does: a git repository with their folders and
 * release tags, and the image builder's command with one `--plugin` per plugin. The repository is a scratch
 * one that stands in for the real remote (git's `insteadOf` maps the address), so nothing is pushed and
 * uncommitted changes are built too. The result replaces `build/`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { INSTALLED_ROADMAP_PLUGIN } from "../../src/lib/plugin-runtime/build/sources.ts";
import { findPlugins } from "../check-no-official-plugins.ts";
import {
	OFFICIAL_DIR,
	officialId,
	pluginTag,
	readPluginPackageJson,
	testedPlugins,
} from "./folders.ts";

const REMOTE = "https://official.invalid/tingbok";
/** What a fresh clone does not have. */
const NOT_COMMITTED = /\/(node_modules|coverage|dist)(\/|$)|\/i18n\.gen\./;

function git(cwd: string, ...args: string[]): void {
	execFileSync(
		"git",
		[
			"-c",
			"user.name=official",
			"-c",
			"user.email=official@example.invalid",
			"-c",
			"commit.gpgsign=false",
			"-c",
			"tag.gpgsign=false",
			...args,
		],
		{ cwd, stdio: ["ignore", "ignore", "inherit"] },
	);
}

/** Writes the stand-in repository into `dir` and returns the specifiers that name its plugins. */
export function makeRepository(root: string, dir: string): string[] {
	mkdirSync(dir, { recursive: true });
	// The same workspace setup as this repository's: the plugins must install from their own lockfiles.
	const { workspaces } = JSON.parse(
		readFileSync(join(root, "package.json"), "utf8"),
	) as { workspaces: string[] };
	writeFileSync(
		join(dir, "package.json"),
		JSON.stringify({ name: "official", private: true, workspaces }),
	);
	const folders = [...testedPlugins(root), INSTALLED_ROADMAP_PLUGIN];
	const plugins = folders.map((folder) => {
		const target = `${OFFICIAL_DIR}/${basename(folder)}`;
		cpSync(join(root, folder), join(dir, target), {
			recursive: true,
			filter: (path) => !NOT_COMMITTED.test(path.slice(root.length)),
		});
		const { version } = readPluginPackageJson(join(root, folder));
		return { target, version: version! };
	});
	git(dir, "init", "-q", "-b", "master");
	git(dir, "add", "-A");
	git(dir, "commit", "-q", "-m", "official plugins");
	// The app's own release tag, which must not be taken for a plugin's.
	git(dir, "tag", "v999.0.0");
	return plugins.map(({ target, version }) => {
		git(dir, "tag", pluginTag(target, version));
		return `${REMOTE}:${target}@v${version}`;
	});
}

/** Builds the app at `root` with every official plugin and fixture, and a plugin that builds on one; throws when that fails. */
export function installOfficialPlugins(root: string): void {
	const scratch = mkdtempSync(join(tmpdir(), "official-plugins-"));
	try {
		const repository = join(scratch, "repository");
		const specifiers = makeRepository(root, repository);
		const result = spawnSync(
			process.execPath,
			[
				join(root, "scripts/tingbok-build.ts"),
				...specifiers.flatMap((specifier) => ["--plugin", specifier]),
			],
			{
				cwd: root,
				stdio: "inherit",
				env: {
					...process.env,
					GIT_CONFIG_COUNT: "1",
					GIT_CONFIG_KEY_0: `url.file://${repository}.insteadOf`,
					GIT_CONFIG_VALUE_0: REMOTE,
				},
			},
		);
		if (result.status !== 0) throw new Error("the image builder failed");
		const build = join(root, "build");
		const ids = testedPlugins(root).map(officialId);
		// This also proves that the check of the default image recognises these plugins.
		const missing = ids.filter((id) => findPlugins(build, [id]).length === 0);
		if (missing.length > 0)
			throw new Error(`the build does not contain ${missing.join(", ")}`);
		console.log(`official:install: build/ contains ${ids.join(", ")}`);
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}
