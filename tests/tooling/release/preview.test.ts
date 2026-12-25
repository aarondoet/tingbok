import { execFileSync } from "node:child_process";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { manifestVersion } from "../../../scripts/official/folders.ts";
import { pluginReleaseNotes } from "../../../scripts/release/plugin-release.ts";
import {
	releasedPlugins,
	syncPluginVersion,
} from "../../../scripts/release/plugins.ts";
import { preview, releaseTitle } from "../../../scripts/release/preview.ts";
import {
	parseArgs,
	releaseTags,
	version,
} from "../../../scripts/release/version.ts";

/**
 * A minimal copy of the repository's release setup with the given changesets and the official plugin
 * `feeds` (the fixture plugin in its place).
 */
function fixture(changesets: Record<string, string>): string {
	const root = mkdtempSync(join(tmpdir(), "tingbok-release-test-"));
	writeFileSync(
		join(root, "package.json"),
		JSON.stringify({
			name: "tingbok",
			version: "0.3.1",
			private: true,
			workspaces: [".", "plugins/*"],
		}),
	);
	// Changesets finds the workspaces of npm only beside a lockfile.
	writeFileSync(
		join(root, "package-lock.json"),
		JSON.stringify({ name: "tingbok", version: "0.3.1", packages: {} }),
	);
	const plugin = join(root, "plugins/feeds");
	cpSync("tests/fixtures/official-plugins/sample", plugin, {
		recursive: true,
	});
	const pluginPackage = join(plugin, "package.json");
	writeFileSync(
		pluginPackage,
		readFileSync(pluginPackage, "utf8").replace(
			"@tingbok/plugin-sample",
			"@tingbok/plugin-feeds",
		),
	);
	cpSync(".changeset/config.json", join(root, ".changeset/config.json"));
	cpSync("scripts/release", join(root, "scripts/release"), { recursive: true });
	mkdirSync(join(root, "packages/sdk"), { recursive: true });
	writeFileSync(
		join(root, "packages/sdk/package.json"),
		JSON.stringify({ name: "sdk", version: "1.0.0", private: true }),
	);
	mkdirSync(join(root, "packages/plugin-sdk"), { recursive: true });
	writeFileSync(
		join(root, "packages/plugin-sdk/package.json"),
		JSON.stringify({
			name: "@tingbok/plugin-sdk",
			version: "0.3.1",
			private: true,
		}),
	);
	for (const [name, content] of Object.entries(changesets)) {
		writeFileSync(join(root, ".changeset", `${name}.md`), content);
	}
	return root;
}

describe("release preview", () => {
	it("shows the next version, its notes and image tags without changing anything", () => {
		const root = fixture({
			feature:
				'---\n"tingbok": minor\n---\n\nAdded a feature.\n\nUpgrade: restart all instances.\n',
		});
		const before = readFileSync(join(root, "package.json"), "utf8");
		expect(preview(root)).toEqual({
			title: "v0.4.0",
			app: {
				version: "0.4.0",
				tag: "v0.4.0",
				notes:
					"### Upgrade notes\n\n- restart all instances.\n\n### Minor Changes\n\n- Added a feature.",
				imageTags: ["0.4.0", "0.4", "0", "latest"],
			},
			plugins: [],
		});
		expect(readFileSync(join(root, "package.json"), "utf8")).toBe(before);
	}, 60_000);

	it("raises the bump with --bump and reports nothing to release without changesets", () => {
		const root = fixture({
			fix: '---\n"tingbok": patch\n---\n\nFixed a bug.\n',
		});
		expect(preview(root, "major")?.app?.version).toBe("1.0.0");
		expect(preview(fixture({}))).toBeUndefined();
	}, 60_000);
});

const FEEDS =
	'---\n"@tingbok/plugin-feeds": minor\n---\n\nAdded feeds.\n\nUpgrade: rebuild your image.\n';

describe("the release of an official plugin", () => {
	it("stands on its own: the app keeps its version", () => {
		expect(preview(fixture({ feeds: FEEDS }))).toEqual({
			title: "feeds v0.1.0",
			app: undefined,
			plugins: [
				{
					folder: "plugins/feeds",
					version: "0.1.0",
					tag: "plugins/feeds/v0.1.0",
					notes:
						"### Upgrade notes\n\n- rebuild your image.\n\n### Minor Changes\n\n- Added feeds.",
				},
			],
		});
	}, 60_000);

	it("goes out with the app, and writes its version wherever the plugin states it", () => {
		const root = fixture({
			feeds: FEEDS,
			fix: '---\n"tingbok": patch\n---\n\nFixed a bug.\n',
		});
		// `changeset version` reads the branch it runs on.
		execFileSync("git", ["init", "-q", "-b", "master"], { cwd: root });
		const release = version(root, { lock: false })!;
		expect(release.app).toBe("0.3.2");
		expect(releaseTags(release)).toEqual(["v0.3.2", "plugins/feeds/v0.1.0"]);
		expect(releaseTitle(release.app, release.plugins)).toBe(
			"v0.3.2, feeds v0.1.0",
		);

		const plugin = join(root, "plugins/feeds");
		const json = (name: string) =>
			JSON.parse(readFileSync(join(plugin, name), "utf8"));
		expect(json("package.json").version).toBe("0.1.0");
		expect(json("package-lock.json").version).toBe("0.1.0");
		expect(json("package-lock.json").packages[""].version).toBe("0.1.0");
		expect(json("api.snapshot.json").version).toBe("0.1.0");
		expect(
			manifestVersion(readFileSync(join(plugin, "manifest.ts"), "utf8")),
		).toBe("0.1.0");

		expect(pluginReleaseNotes(root, "plugins/feeds/v0.1.0", "o/tingbok")).toBe(
			"### Upgrade notes\n\n- rebuild your image.\n\n### Minor Changes\n\n- Added feeds.\n\n### Installation\n\nThis plugin is not part of the Tingbok image. Add it to your own image with\n\n```sh\ntingbok-build --plugin github.com/o/tingbok/plugins/feeds@v0.1.0\n```\n",
		);
		expect(() =>
			pluginReleaseNotes(root, "plugins/feeds/v0.2.0", "o/tingbok"),
		).toThrow(/does not name the current version/);
		rmSync(join(plugin, "CHANGELOG.md"));
		expect(() =>
			pluginReleaseNotes(root, "plugins/feeds/v0.1.0", "o/tingbok"),
		).toThrow(/has no section for 0\.1\.0/);
	}, 60_000);

	it("tags only a plugin whose version the commit raised, not one that is new in it", () => {
		const root = fixture({});
		const [plugin] = releasedPlugins(root, () => "0.0.1");
		expect(plugin!.tag).toBe("plugins/feeds/v0.0.0");
		expect(releasedPlugins(root, () => "0.0.0")).toEqual([]);
		expect(releasedPlugins(root, () => undefined)).toEqual([]);
	});

	it("refuses a manifest that does not state the old version", () => {
		const root = fixture({});
		expect(() =>
			syncPluginVersion(join(root, "plugins/feeds"), {
				from: "0.5.0",
				to: "0.6.0",
			}),
		).toThrow(/does not have the version 0\.5\.0/);
	});
});

describe("the scripts of the jobs without npm ci", () => {
	it("import no npm package", () => {
		const root = fixture({});
		cpSync("scripts/official", join(root, "scripts/official"), {
			recursive: true,
		});
		const git = (...args: string[]) =>
			execFileSync(
				"git",
				["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args],
				{ cwd: root, encoding: "utf8" },
			);
		git("init", "-q", "-b", "master");
		git("add", "-A");
		git("-c", "commit.gpgsign=false", "commit", "-q", "-m", "x");
		const run = (script: string, args: string[], env = {}) =>
			execFileSync(process.execPath, [join(root, script), ...args], {
				cwd: root,
				encoding: "utf8",
				env: { ...process.env, ...env },
			});
		expect(run("scripts/release/plugin-release.ts", ["tags", "HEAD"])).toBe("");
		expect(
			run("scripts/release/changeset-check.ts", [], {
				BASE: "HEAD",
				LABELS: "no-changeset",
			}),
		).toContain("no changeset needed");
	});
});

describe("parseArgs", () => {
	it("reads --bump and --no-lock", () => {
		expect(parseArgs([])).toEqual({ bump: undefined, lock: true });
		expect(parseArgs(["--bump", "minor", "--no-lock"])).toEqual({
			bump: "minor",
			lock: false,
		});
		expect(parseArgs(["--bump", ""])).toEqual({ bump: undefined, lock: true });
		expect(() => parseArgs(["--bump", "huge"])).toThrow(
			/--bump must be one of/,
		);
	});
});
