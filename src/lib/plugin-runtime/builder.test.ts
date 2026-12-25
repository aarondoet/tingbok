import { describe, expect, it } from "vitest";
import {
	copiedIntoScratch,
	describeResolved,
	gitEnvironment,
	installArgs,
	parseBuildSpecs,
	pluginSourcesJson,
	pluginsLocalSource,
	tokenFromSecret,
} from "./builder.ts";
import { parseSpecifier } from "./sources.ts";

describe("the specifiers of tingbok-build", () => {
	it("parses git and npm specifiers as the resolver reads them", () => {
		expect(
			parseBuildSpecs([
				"github.com/acme/tingbok-budget@v1.2.0",
				"npm:tingbok-minutes@^1.0.0",
			]),
		).toEqual([
			parseSpecifier("github.com/acme/tingbok-budget@v1.2.0"),
			parseSpecifier("npm:tingbok-minutes@^1.0.0"),
		]);
	});

	it("accepts an empty list: a build without plugins", () => {
		expect(parseBuildSpecs([])).toEqual([]);
	});

	it("refuses a path: specifier, because a folder on disk cannot be pinned", () => {
		expect(() => parseBuildSpecs(["path:../budget"])).toThrow(
			'plugin specifier "path:../budget": tingbok-build refuses path: specifiers',
		);
	});

	it("reports a malformed specifier through the parser", () => {
		expect(() => parseBuildSpecs(["ftp://example.org/x"])).toThrow(
			/expected path:<folder>/,
		);
	});
});

describe("the installation of a plugin", () => {
	it("runs no scripts, and ignores a workspace around a plugin in a subdirectory", () => {
		const args = ["ci", "--ignore-scripts", "--no-audit", "--no-fund"];
		for (const whole of ["github.com/acme/budget", "npm:tingbok-budget"]) {
			expect(installArgs(parseSpecifier(whole))).toEqual(args);
		}
		expect(
			installArgs(parseSpecifier("github.com/acme/tingbok/plugins/budget")),
		).toEqual([...args, "--workspaces=false"]);
	});
});

describe("the GitHub token", () => {
	it("reads the secret's contents without surrounding whitespace", () => {
		expect(tokenFromSecret("ghp_abc\n")).toBe("ghp_abc");
	});

	it("treats an empty or missing secret as no token", () => {
		expect(tokenFromSecret("  \n")).toBeUndefined();
		expect(tokenFromSecret(undefined)).toBeUndefined();
	});

	it("is passed to git as a header for github.com, not on the command line", () => {
		expect(gitEnvironment(undefined)).toEqual({});
		const env = gitEnvironment("ghp_abc");
		expect(env).toEqual({
			GIT_CONFIG_COUNT: "1",
			GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
			GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from("x-access-token:ghp_abc").toString("base64")}`,
		});
		expect(Object.values(env).join(" ")).not.toContain("ghp_abc");
	});
});

describe("plugins.local.ts of the scratch copy", () => {
	it("lists one path entry per plugin folder, in order", () => {
		expect(pluginsLocalSource(["plugins/0", "plugins/1/printer"])).toBe(
			'export default [\n\t{ path: "plugins/0" },\n\t{ path: "plugins/1/printer" },\n];\n',
		);
	});

	it("is an empty list when no plugin was given", () => {
		expect(pluginsLocalSource([])).toBe("export default [\n];\n");
	});
});

describe("the files of the scratch copy", () => {
	const root = "/app";

	it("copies the sources and not node_modules, the release build or git", () => {
		expect(copiedIntoScratch(root, "/app/src/index.ts")).toBe(true);
		expect(copiedIntoScratch(root, "/app/package.json")).toBe(true);
		expect(copiedIntoScratch(root, "/app/node_modules")).toBe(false);
		expect(copiedIntoScratch(root, "/app/node_modules/vite/index.js")).toBe(
			false,
		);
		expect(copiedIntoScratch(root, "/app/build/server.js")).toBe(false);
		expect(copiedIntoScratch(root, "/app/.git/HEAD")).toBe(false);
	});

	it("copies the root itself", () => {
		expect(copiedIntoScratch(root, root)).toBe(true);
	});
});

describe("the resolved plugin in the build log", () => {
	const spec = parseSpecifier("github.com/acme/tingbok-budget@v1.2.0");

	it("names a tag with its commit", () => {
		expect(
			describeResolved(spec, {
				kind: "tag",
				tag: "v1.2.0",
				version: "1.2.0",
				commit: "a".repeat(40),
				reproducible: true,
			}),
		).toBe(`${spec.text}: tag v1.2.0 at commit ${"a".repeat(40)}`);
	});

	it("names a commit", () => {
		expect(
			describeResolved(spec, {
				kind: "commit",
				commit: "b".repeat(40),
				reproducible: true,
			}),
		).toBe(`${spec.text}: commit ${"b".repeat(40)}`);
	});

	it("names a branch as not reproducible", () => {
		expect(
			describeResolved(spec, {
				kind: "branch",
				branch: "main",
				commit: "c".repeat(40),
				reproducible: false,
			}),
		).toBe(
			`${spec.text}: branch main at commit ${"c".repeat(40)} (not reproducible)`,
		);
	});
});

describe("pluginSourcesJson", () => {
	it("records each git plugin's pin, resolved tag and commit, and each npm package", () => {
		const git = parseSpecifier("github.com/acme/tingbok-printer/ipp@v0.3.1");
		const npm = parseSpecifier("npm:tingbok-budget@^1.2.0");
		const json = JSON.parse(
			pluginSourcesJson([
				{
					spec: git,
					resolved: {
						kind: "tag",
						tag: "v0.3.1",
						version: "0.3.1",
						commit: "a".repeat(40),
						reproducible: true,
					},
				},
				{ spec: npm, resolved: undefined },
			]),
		);
		expect(json).toEqual({
			version: 1,
			plugins: [
				{
					source: "git",
					specifier: "github.com/acme/tingbok-printer/ipp@v0.3.1",
					url: "https://github.com/acme/tingbok-printer.git",
					subdir: "ipp",
					ref: "v0.3.1",
					tag: "v0.3.1",
					commit: "a".repeat(40),
					reproducible: true,
				},
				{
					source: "npm",
					specifier: "npm:tingbok-budget@^1.2.0",
					name: "tingbok-budget",
					range: "^1.2.0",
				},
			],
		});
	});

	it("marks a branch as not reproducible and refuses a folder", () => {
		const json = JSON.parse(
			pluginSourcesJson([
				{
					spec: parseSpecifier("github.com/acme/x@feature"),
					resolved: {
						kind: "branch",
						branch: "feature",
						commit: "b".repeat(40),
						reproducible: false,
					},
				},
			]),
		);
		expect(json.plugins[0].tag).toBeUndefined();
		expect(json.plugins[0].reproducible).toBe(false);
		expect(() =>
			pluginSourcesJson([
				{ spec: parseSpecifier("path:./x"), resolved: undefined },
			]),
		).toThrow(/no source record for path/);
	});
});
