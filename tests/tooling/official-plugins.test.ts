/*
 * The rules of the official plugins (`plugins/`): each one is broken in a copy of the fixture plugin, in a
 * scratch repository of its own.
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
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { plugins } from "../../plugins.config.ts";
import {
	findPlugins,
	holdsApp,
} from "../../scripts/check-no-official-plugins.ts";
import { checkApis } from "../../scripts/official-plugins.ts";
import { officialProblems } from "../../scripts/official/check.ts";
import {
	changesetBumps,
	pendingBumps,
} from "../../scripts/official/changesets.ts";
import {
	OFFICIAL_DIR,
	officialPlugins,
	testedPlugins,
} from "../../scripts/official/folders.ts";
import { importsOf } from "../../scripts/official/imports.ts";
import { makeRepository } from "../../scripts/official/install.ts";

const REPO = resolve(import.meta.dirname, "../..");
const FOLDER = "plugins/sample";
const scratches: string[] = [];
let root: string;

afterAll(() => {
	for (const dir of scratches) rmSync(dir, { recursive: true, force: true });
});

/** A repository with the fixture as its only official plugin, and what the checks read of the host. */
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "official-"));
	scratches.push(root);
	cpSync(
		join(REPO, "tests/fixtures/official-plugins/sample"),
		join(root, FOLDER),
		{ recursive: true, filter: (path) => !path.includes("i18n.gen") },
	);
	// Its tests import the repository's helpers, one folder further up than from the fixture's place.
	for (const test of ["client.svelte.test.ts", "server.integration.test.ts"]) {
		change(test, (text) =>
			text.replaceAll("../../../helpers", "../../tests/helpers"),
		);
	}
	for (const test of [
		"tests/e2e/sample.test.ts",
		"tests/multi-instance/sample.test.ts",
	]) {
		change(test, (text) =>
			text.replaceAll("../../../../../", "../../../../tests/"),
		);
	}
	mkdirSync(join(root, "packages/plugin-sdk"), { recursive: true });
	cpSync(
		join(REPO, "packages/plugin-sdk/package.json"),
		join(root, "packages/plugin-sdk/package.json"),
	);
});

function change(file: string, edit: (text: string) => string): void {
	const path = join(root, FOLDER, file);
	writeFileSync(path, edit(readFileSync(path, "utf8")));
}

function changePackage(edit: (pkg: Record<string, unknown>) => void): void {
	change("package.json", (text) => {
		const pkg = JSON.parse(text) as Record<string, unknown>;
		edit(pkg);
		return JSON.stringify(pkg);
	});
}

const problems = () => officialProblems(root, FOLDER);

describe("the rules of an official plugin", () => {
	it("pass for the fixture", () => {
		expect(problems()).toEqual([]);
	});

	it("include those of every plugin", () => {
		writeFileSync(join(root, FOLDER, ".env"), "");
		expect(problems()).toEqual([
			".env is a host file and must not be in a plugin folder",
		]);
	});

	it("fix the names", () => {
		changePackage((pkg) => {
			pkg.name = "feeds";
			pkg.private = false;
			(pkg.tingbokPlugin as { id: string }).id = "acme:sample";
		});
		expect(problems()).toEqual([
			"its id is acme:sample, but the folder sample stands for tingbok:sample",
			"package.json: its name is feeds, not @tingbok/plugin-sample",
			'package.json: "private": true is missing',
		]);
	});

	it("keep dependencies out of the runtime image and the host's packages out of the bundle", () => {
		changePackage((pkg) => {
			pkg.dependencies = { marked: "^1.0.0" };
			pkg.devDependencies = { yaml: "^2.9.1", svelte: "^5.0.0" };
			pkg.peerDependencies = { valibot: "*", semver: "*" };
		});
		const found = problems();
		expect(found).toContain(
			"package.json: marked is in dependencies; the build bundles it, so it belongs in devDependencies",
		);
		expect(found).toContain(
			"package.json: svelte comes from the host; declare it as an optional peer dependency",
		);
		expect(found).toContain(
			"package.json: the peer dependency semver must be optional, or npm installs a second copy",
		);
		expect(found).toContain(
			"package.json: @tingbok/plugin-sdk is not a peer dependency",
		);
	});

	it("need a lockfile that matches package.json", () => {
		changePackage((pkg) => {
			pkg.devDependencies = { yaml: "^2.8.0" };
		});
		expect(problems()[0]).toMatch(/^package-lock\.json does not match/);
		rmSync(join(root, FOLDER, "package-lock.json"));
		expect(problems()[0]).toMatch(/^package-lock\.json is missing/);
	});

	it("allow only the release step to raise the version", () => {
		change("manifest.ts", (text) => text.replace('"0.0.0"', '"0.1.0"'));
		expect(problems()).toEqual([
			"the manifest's version 0.1.0 differs from package.json's 0.0.0",
		]);
		changePackage((pkg) => {
			pkg.version = "0.1.0";
		});
		change("package-lock.json", (text) =>
			text.replaceAll('"version": "0.0.0"', '"version": "0.1.0"'),
		);
		expect(problems()).toEqual([
			"version 0.1.0 has no section in CHANGELOG.md: add a changeset instead of changing the version",
		]);
		writeFileSync(
			join(root, FOLDER, "CHANGELOG.md"),
			"# x\n\n## 0.1.0\n\n- Added feeds.\n",
		);
		expect(problems()).toEqual([]);
		change("manifest.ts", (text) =>
			text.replace('version: "0.1.0"', "version: VERSION"),
		);
		expect(problems()[0]).toMatch(/needs exactly one line/);
	});

	it("allow shipped code to import only the public SDK, its own files and declared packages", () => {
		change(
			"names.ts",
			(text) => `import "../../src/lib/server/config.ts";
import "#lib/server/config.ts";
import "@tingbok/plugin-sdk/testing";
import "@tingbok/plugin-sdk/time";
import "node:crypto";
import "semver/functions/gt";
export * from "../other/names.ts";
void import("$app/state");
${text}`,
		);
		change("Hello.svelte", (text) =>
			text.replace(
				"<script lang",
				'<script module>import "pino";</script>\n<script lang',
			),
		);
		expect(problems()).toEqual([
			'Hello.svelte: "pino" is not declared in the plugin\'s package.json',
			'names.ts: "../../src/lib/server/config.ts" is outside the plugin\'s folder',
			'names.ts: "#lib/server/config.ts" belongs to the host',
			'names.ts: "@tingbok/plugin-sdk/testing" is an SDK entry for tests and the host',
			'names.ts: "semver/functions/gt" is not declared in the plugin\'s package.json',
			'names.ts: "../other/names.ts" is outside the plugin\'s folder',
			'names.ts: "$app/state" belongs to the host',
		]);
	});

	it("let its tests use the repository's helpers, but not the app's code", () => {
		change(
			"names.test.ts",
			(text) => `import "../../tests/helpers/clock.ts";
import "../../src/lib/server/config.ts";
import "#lib/server/config.ts";
${text}`,
		);
		expect(problems()).toEqual([
			'names.test.ts: "../../src/lib/server/config.ts" is outside the plugin\'s folder',
			'names.test.ts: "#lib/server/config.ts" belongs to the host',
		]);
	});
});

describe("importsOf", () => {
	it("reads the scripts of a component, not its markup", () => {
		expect(
			importsOf(
				"A.svelte",
				'<script module>import a from "a";</script><script>import "b";</script><p>import "c"</p>',
			),
		).toEqual(["a", "b"]);
	});
});

describe("the API of an official plugin", () => {
	const git = (...args: string[]) =>
		execFileSync(
			"git",
			[
				"-c",
				"user.name=t",
				"-c",
				"user.email=t@example.invalid",
				"-c",
				"commit.gpgsign=false",
				"-c",
				"tag.gpgsign=false",
				...args,
			],
			{ cwd: root, stdio: "pipe" },
		);

	it("must be covered by the pending changesets since the plugin's last release", async () => {
		symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"), "dir");
		mkdirSync(join(root, "messages"));
		writeFileSync(join(root, "messages/en.json"), "{}\n");
		mkdirSync(join(root, "src/lib/i18n"), { recursive: true });
		for (const file of ["runtime.ts", "functions.ts", "locales.ts"]) {
			symlinkSync(
				join(REPO, "src/lib/i18n", file),
				join(root, "src/lib/i18n", file),
			);
		}
		writeFileSync(join(root, ".gitignore"), "node_modules\ni18n.gen.*\n");
		git("init", "-q");
		git("add", "-A");
		git("commit", "-q", "-m", "release");
		// A release of the app is not one of the plugin.
		git("tag", "v1.0.0");
		const [unreleased] = await checkApis(root, [FOLDER], false);
		expect(unreleased!.messages[1]).toContain("new plugin");
		git("tag", "plugins/sample/v0.0.0");

		change("manifest.ts", (text) =>
			text.replace(
				"permissions: [",
				'hookPoints: [{ name: "saved" }],\n\tpermissions: [',
			),
		);
		await checkApis(root, [FOLDER], true);
		const [uncovered] = await checkApis(root, [FOLDER], false);
		expect(uncovered!.ok).toBe(false);
		expect(uncovered!.messages).toContain(
			"compared with plugins/sample/v0.0.0",
		);
		expect(uncovered!.messages.join("\n")).toContain(
			"needs at least 0.1.0; found 0.0.0",
		);

		mkdirSync(join(root, ".changeset"));
		const changeset = (bump: string) =>
			writeFileSync(
				join(root, ".changeset/a.md"),
				`---\n"@tingbok/plugin-sample": ${bump}\n---\n\nAdded.\n`,
			);
		changeset("patch");
		expect((await checkApis(root, [FOLDER], false))[0]!.ok).toBe(false);
		changeset("minor");
		expect((await checkApis(root, [FOLDER], false))[0]!.ok).toBe(true);
	}, 90_000);
});

describe("the pending changesets", () => {
	it("give each package its highest bump", () => {
		mkdirSync(join(root, ".changeset"));
		const write = (name: string, text: string) =>
			writeFileSync(join(root, ".changeset", name), text);
		write("README.md", '---\n"tingbok": major\n---\n');
		write(
			"a.md",
			'---\n"tingbok": minor\n"@tingbok/plugin-a": patch\n---\n\nX.',
		);
		write("b.md", "---\n'tingbok': patch\n---\n\nY.");
		write("empty.md", "---\n---\n");
		expect(pendingBumps(root)).toEqual(
			new Map([
				["tingbok", "minor"],
				["@tingbok/plugin-a", "patch"],
			]),
		);
		expect(changesetBumps('No front matter\n"x": major')).toEqual({});
	});
});

describe("the installation as an operator does it", () => {
	it("takes each plugin from its own release tag of a repository that also has the app's", () => {
		const dir = join(root, "repository");
		const specifiers = makeRepository(REPO, dir);
		expect(specifiers).toContain(
			"https://official.invalid/tingbok:plugins/sample@v0.0.0",
		);
		// The last one is no official plugin, but builds on one, as a plugin of somebody else would.
		expect(specifiers).toHaveLength(testedPlugins(REPO).length + 1);
		expect(specifiers.at(-1)).toBe(
			"https://official.invalid/tingbok:plugins/roadmap-poll@v0.1.0",
		);
		const tags = execFileSync("git", ["tag"], { cwd: dir, encoding: "utf8" });
		expect(tags.split("\n")).toContain("plugins/sample/v0.0.0");
		expect(tags.split("\n")).toContain("v999.0.0");
		const files = execFileSync("git", ["ls-files"], {
			cwd: dir,
			encoding: "utf8",
		});
		expect(files).toContain("plugins/sample/package-lock.json");
		expect(files).not.toContain("i18n.gen");
	});
});

describe("the default build", () => {
	it("lists no official plugin and does not get their sources", () => {
		expect(
			plugins.filter((entry) => entry.startsWith(`${OFFICIAL_DIR}/`)),
		).toEqual([]);
		const ignored = readFileSync(join(REPO, ".dockerignore"), "utf8");
		expect(ignored.split("\n")).toContain(`${OFFICIAL_DIR}/`);
	});

	it("fails the check when a plugin's id is in it, but not for the workspace manifests", () => {
		const image = join(root, "image");
		mkdirSync(join(image, "build"), { recursive: true });
		writeFileSync(join(image, "package-lock.json"), "tingbok:sample");
		expect(findPlugins(image, ["tingbok:sample"])).toEqual([]);
		writeFileSync(join(image, "build/a.js"), 'id: "tingbok:sample"');
		expect(findPlugins(image, ["tingbok:sample"])).toHaveLength(1);
	});

	it("is not checked when the folder holds no built app", () => {
		const image = join(root, "empty-image");
		mkdirSync(join(image, "build/sdk"), { recursive: true });
		expect(holdsApp(image)).toBe(false);
		writeFileSync(join(image, "build/server.js"), "");
		expect(holdsApp(image)).toBe(true);
		expect(holdsApp(join(image, "build"))).toBe(true);
	});

	it("finds the official plugins by their folders", () => {
		expect(officialPlugins(root)).toEqual([FOLDER]);
		expect(officialPlugins(join(root, "packages"))).toEqual([]);
	});
});
