/*
 * The `plugin-versions` check end to end: a temporary git repository holds one plugin (a copy of a
 * fixture), and the check runs against its base commit as CI does.
 */
import { execFileSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runPluginChecks } from "../../scripts/plugin-versions.ts";

const REPO = resolve(import.meta.dirname, "../..");
const PLUGIN = "plugins/lib";
const GIT = [
	"-c",
	"user.name=test",
	"-c",
	"user.email=test@example.invalid",
	"-c",
	"commit.gpgsign=false",
];

let root: string;

function git(...args: string[]): string {
	return execFileSync("git", [...GIT, ...args], {
		cwd: root,
		encoding: "utf8",
	});
}

function commit(message: string): string {
	git("add", "-A");
	git("commit", "-q", "-m", message);
	return git("rev-parse", "HEAD").trim();
}

/** The fixture's manifest with a version and, optionally, one hook point. */
function manifest(version: string, hookPoint: boolean): string {
	return `import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "example:lib",
	version: "${version}",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,${hookPoint ? '\n\thookPoints: [{ name: "saved" }],' : ""}
});
`;
}

function writeManifest(version: string, hookPoint: boolean): void {
	writeFileSync(
		join(root, PLUGIN, "manifest.ts"),
		manifest(version, hookPoint),
	);
}

function check(base: string, write = false) {
	return runPluginChecks({ root, entries: [PLUGIN], base, write });
}

beforeAll(() => {
	root = mkdtempSync(join(tmpdir(), "plugin-versions-"));
	// The plugin imports the SDK and the host's dependencies, which the repository's node_modules provides.
	symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"), "dir");
	cpSync(
		join(REPO, "tests/fixtures/plugins/example-lib-v1"),
		join(root, PLUGIN),
		{
			recursive: true,
		},
	);
	// Server code may use message functions, whose module also has a Svelte component.
	const server = join(root, PLUGIN, "server.ts");
	writeFileSync(
		server,
		`import { messageByKey } from "@tingbok/plugin-sdk/i18n";\n${readFileSync(server, "utf8")}\nexport const title = () => messageByKey("title");\n`,
	);
	// The plugin's messages compile into the core catalogue, which the temporary repository lacks: a
	// message is a function carrying its key, which is all the manifest and the snapshot need.
	const generated = join(root, "src/lib/i18n/generated/m");
	mkdirSync(generated, { recursive: true });
	for (const key of [
		"plugin_example_lib_description",
		"plugin_example_lib_title",
	]) {
		writeFileSync(
			join(generated, `${key}.js`),
			`export default Object.assign(() => "${key}", { key: "${key}" });\n`,
		);
	}
	git("init", "-q");
});

afterAll(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("plugin-versions", () => {
	it("accepts a new plugin, then passes on a clean tree once its snapshot is committed", async () => {
		writeFileSync(join(root, ".gitignore"), "node_modules\n");
		const withoutSnapshot = commit("plugin without a snapshot");

		const [missing] = await check(withoutSnapshot);
		expect(missing!.ok).toBe(false);
		expect(missing!.messages).toEqual([
			"plugins/lib/api.snapshot.json is missing or out of date: run npm run plugin:api and commit it",
			"example:lib: new plugin, version 1.2.0",
		]);

		await check("HEAD", true);
		const snapshot = commit("snapshot of the plugin");
		const [clean] = await check(snapshot);
		expect(clean).toEqual({
			id: "example:lib",
			ok: true,
			messages: ["example:lib: version 1.2.0"],
		});
	}, 60_000);

	it("fails an added hook point until the snapshot is written and the version is a minor bump", async () => {
		const base = git("rev-parse", "HEAD").trim();
		writeManifest("1.2.0", true);

		const [stale] = await check(base);
		expect(stale!.ok).toBe(false);
		expect(stale!.messages[0]).toContain("out of date");
		expect(stale!.messages[1]).toBe(
			"example:lib: the public API changed (hookPoints.saved.name added) and needs at least 1.3.0; found 1.2.0",
		);

		await check(base, true);
		const [unbumped] = await check(base);
		expect(unbumped!.ok).toBe(false);
		expect(unbumped!.messages).toEqual([
			"example:lib: the public API changed (hookPoints.saved.name added) and needs at least 1.3.0; found 1.2.0",
			"warning: the hook point saved is declared, but nothing fires it",
		]);

		writeManifest("1.3.0", true);
		await check(base, true);
		const [bumped] = await check(base);
		expect(bumped!.ok).toBe(true);
	}, 60_000);

	it("needs a major bump for a removed hook point, and refuses a version that went down without an API change", async () => {
		const base = commit("minor release with a hook point");
		writeManifest("1.3.0", false);
		await check(base, true);

		const [removed] = await check(base);
		expect(removed!.ok).toBe(false);
		expect(removed!.messages[0]).toBe(
			"example:lib: the public API changed (hookPoints.saved.name removed) and needs at least 2.0.0; found 1.3.0",
		);

		writeManifest("1.2.0", true);
		await check(base, true);
		const [lower] = await check(base);
		expect(lower!.messages[0]).toBe(
			"example:lib: version 1.2.0 is lower than 1.3.0",
		);
	}, 60_000);

	it("refuses a base commit that is not in the repository", async () => {
		await expect(check("no-such-commit")).rejects.toThrow(
			/the base commit no-such-commit is not available/,
		);
	});

	it("writes the same snapshot text on every run", async () => {
		writeManifest("2.0.0", false);
		await check("HEAD", true);
		const first = readFileSync(join(root, PLUGIN, "api.snapshot.json"), "utf8");
		await check("HEAD", true);
		expect(readFileSync(join(root, PLUGIN, "api.snapshot.json"), "utf8")).toBe(
			first,
		);
	}, 60_000);

	it("has no plugins to check when none are listed", async () => {
		await expect(
			runPluginChecks({ root, entries: [], base: "HEAD", write: false }),
		).resolves.toEqual([]);
	});
});

/*
 * `check --host`: the plugin has its own repository outside the host, and its version follows that
 * repository's newest release tag.
 */
describe("plugin-versions for a plugin outside the host", () => {
	let host: string;
	let plugin: string;
	const external = { sdkVersion: "1.0.0" };

	function inPlugin(...args: string[]): void {
		execFileSync("git", [...GIT, "-c", "tag.gpgsign=false", ...args], {
			cwd: plugin,
			stdio: "pipe",
		});
	}

	function release(tag?: string): void {
		inPlugin("add", "-A");
		inPlugin("commit", "-q", "--allow-empty", "-m", tag ?? "work");
		if (tag) inPlugin("tag", tag);
	}

	function checkExternal(base?: string, write = false) {
		return runPluginChecks({
			root: host,
			entries: [plugin],
			base,
			write,
			external,
		});
	}

	function setManifest(version: string, hookPoint: boolean): void {
		writeFileSync(join(plugin, "manifest.ts"), manifest(version, hookPoint));
	}

	beforeAll(() => {
		host = mkdtempSync(join(tmpdir(), "plugin-versions-host-"));
		plugin = join(mkdtempSync(join(tmpdir(), "plugin-versions-own-")), "lib");
		cpSync(join(REPO, "tests/fixtures/plugins/example-lib-v1"), plugin, {
			recursive: true,
		});
		for (const dir of [host, plugin]) {
			symlinkSync(join(REPO, "node_modules"), join(dir, "node_modules"), "dir");
		}
		mkdirSync(join(host, "messages"));
		writeFileSync(join(host, "messages/en.json"), "{}\n");
		// The host compiles the plugin's messages, and the compiled modules import its message runtime.
		mkdirSync(join(host, "src/lib/i18n"), { recursive: true });
		for (const file of ["runtime.ts", "functions.ts", "locales.ts"]) {
			symlinkSync(
				join(REPO, "src/lib/i18n", file),
				join(host, "src/lib/i18n", file),
			);
		}
		writeFileSync(join(plugin, ".gitignore"), "node_modules\ni18n.gen.*\n");
	});

	afterAll(() => {
		rmSync(host, { recursive: true, force: true });
		rmSync(join(plugin, ".."), { recursive: true, force: true });
	});

	it("reports a folder without a repository or a release tag as new", async () => {
		await checkExternal(undefined, true);
		const [noRepository] = await checkExternal();
		expect(noRepository!.ok).toBe(true);
		expect(noRepository!.messages.slice(0, 2)).toEqual([
			"no release tag vX.Y.Z to compare the version with",
			"example:lib: new plugin, version 1.2.0",
		]);

		inPlugin("init", "-q");
		release();
		const [untagged] = await checkExternal();
		expect(untagged!.messages[0]).toBe(
			"no release tag vX.Y.Z to compare the version with",
		);
	}, 60_000);

	it("compares with the newest release tag of the plugin's repository", async () => {
		release("v1.2.0");
		setManifest("1.2.0", true);
		await checkExternal(undefined, true);

		const [unbumped] = await checkExternal();
		expect(unbumped!.ok).toBe(false);
		expect(unbumped!.messages.slice(0, 2)).toEqual([
			"compared with v1.2.0",
			"example:lib: the public API changed (hookPoints.saved.name added) and needs at least 1.3.0; found 1.2.0",
		]);

		setManifest("1.3.0", true);
		await checkExternal(undefined, true);
		const [bumped] = await checkExternal();
		expect(bumped!.ok).toBe(true);

		// A later release is the one to compare with, whatever order the tags were made in.
		release("v1.3.0");
		inPlugin("tag", "v1.0.0", "v1.2.0");
		const [released] = await checkExternal();
		expect(released!.messages[0]).toBe("compared with v1.3.0");
		expect(released!.ok).toBe(true);
	}, 60_000);

	it("compares with the given base instead, and refuses one the plugin does not have", async () => {
		const [given] = await checkExternal("v1.2.0");
		expect(given!.messages.slice(0, 2)).toEqual([
			"compared with v1.2.0",
			"example:lib: version 1.3.0",
		]);
		await expect(checkExternal("no-such-commit")).rejects.toThrow(
			/the base commit no-such-commit is not available/,
		);
	}, 60_000);

	it("compares a plugin in a subfolder with the release tags of that folder", async () => {
		const repository = mkdtempSync(join(tmpdir(), "plugin-versions-mono-"));
		const inRepository = (...args: string[]) =>
			execFileSync("git", [...GIT, "-c", "tag.gpgsign=false", ...args], {
				cwd: repository,
				stdio: "pipe",
			});
		try {
			const folder = join(repository, "plugins/lib");
			cpSync(plugin, folder, {
				recursive: true,
				filter: (path) => !/\/(\.git|node_modules)$/.test(path),
			});
			symlinkSync(
				join(REPO, "node_modules"),
				join(repository, "node_modules"),
				"dir",
			);
			writeFileSync(join(repository, ".gitignore"), "node_modules\n");
			inRepository("init", "-q");
			inRepository("add", "-A");
			inRepository("commit", "-q", "-m", "plugin");
			inRepository("tag", "v9.0.0");
			inRepository("tag", "plugins/lib/v1.3.0");
			const [result] = await runPluginChecks({
				root: host,
				entries: [folder],
				base: undefined,
				write: false,
				external,
			});
			expect(result!.messages[0]).toBe("compared with plugins/lib/v1.3.0");
			expect(result!.ok).toBe(true);
		} finally {
			rmSync(repository, { recursive: true, force: true });
		}
	}, 60_000);

	it("says how to write a stale snapshot from the host", async () => {
		setManifest("1.4.0", false);
		const [stale] = await checkExternal();
		expect(stale!.messages[1]).toContain(
			`is missing or out of date: run node scripts/plugin-versions.ts --plugin ${plugin} --write in the host and commit it`,
		);
	}, 60_000);
});
