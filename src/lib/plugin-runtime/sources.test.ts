import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import {
	checkPlugin,
	listRemoteRefs,
	lockfileOf,
	parseLsRemote,
	parseSpecifier,
	type PluginFacts,
	resolveRef,
	specFromLocalEntry,
	newestReleaseTag,
	newestTagUnder,
	type TagSource,
} from "./sources.ts";

const env = {
	...process.env,
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.invalid",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.invalid",
};

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

/**
 * A local repository standing in for a plugin's remote: two commits, a lightweight tag v1.0.0,
 * an annotated tag v1.1.0, a pre-release v2.0.0-rc.1, a non-release tag `nightly` and a branch
 * `feature`. Returns the path (a local URL for git) and the commits.
 */
function remote() {
	const dir = mkdtempSync(join(tmpdir(), "plugin-remote-"));
	git(dir, "init", "-q", "-b", "main");
	git(dir, "commit", "-q", "--allow-empty", "-m", "first");
	const first = git(dir, "rev-parse", "HEAD");
	git(dir, "update-ref", "refs/tags/v1.0.0", first);
	git(dir, "commit", "-q", "--allow-empty", "-m", "second");
	const second = git(dir, "rev-parse", "HEAD");
	git(dir, "tag", "-a", "v1.1.0", "-m", "release 1.1.0");
	git(dir, "update-ref", "refs/tags/v2.0.0-rc.1", second);
	git(dir, "update-ref", "refs/tags/nightly", second);
	git(dir, "checkout", "-q", "-b", "feature");
	return { dir, first, second };
}

describe("parseSpecifier", () => {
	it("parses a GitHub shorthand with an omitted ref", () => {
		expect(parseSpecifier("github.com/acme/tingbok-budget")).toEqual({
			kind: "git",
			text: "github.com/acme/tingbok-budget",
			url: "https://github.com/acme/tingbok-budget.git",
			subdir: undefined,
			ref: undefined,
		});
	});

	it("parses a subdirectory and a ref", () => {
		expect(
			parseSpecifier("github.com/acme/tingbok-printer/ipp@v0.3.1"),
		).toMatchObject({
			kind: "git",
			url: "https://github.com/acme/tingbok-printer.git",
			subdir: "ipp",
			ref: "v0.3.1",
		});
	});

	it("keeps slashes inside a branch name", () => {
		expect(parseSpecifier("github.com/acme/x@feature/print")).toMatchObject({
			ref: "feature/print",
			subdir: undefined,
		});
	});

	it("rejects a GitHub shorthand without owner or repository", () => {
		expect(() => parseSpecifier("github.com/acme")).toThrow(
			/plugin specifier "github.com\/acme": expected github.com/,
		);
		expect(() => parseSpecifier("github.com/")).toThrow(/expected github.com/);
	});

	it("rejects an empty ref or an unsafe subdirectory", () => {
		expect(() => parseSpecifier("github.com/acme/x@")).toThrow(
			/the ref after @ is empty/,
		);
		expect(() => parseSpecifier("github.com/acme/x/a//b")).toThrow(
			/plain relative path/,
		);
		expect(() => parseSpecifier("github.com/acme/x/../b")).toThrow(
			/plain relative path/,
		);
		expect(() => parseSpecifier("github.com/acme/x/./b")).toThrow(
			/plain relative path/,
		);
	});

	it("parses any HTTPS git URL with an optional ref and no subdirectory", () => {
		expect(
			parseSpecifier("https://git.example.org/team/plugin.git@v1.0.0"),
		).toEqual({
			kind: "git",
			text: "https://git.example.org/team/plugin.git@v1.0.0",
			url: "https://git.example.org/team/plugin.git",
			subdir: undefined,
			ref: "v1.0.0",
		});
		expect(parseSpecifier("https://git.example.org/team/plugin")).toMatchObject(
			{
				url: "https://git.example.org/team/plugin",
				ref: undefined,
			},
		);
	});

	it("takes a subdirectory after a colon in a generic URL, so a group path needs no syntax", () => {
		expect(
			parseSpecifier("https://gitlab.com/org/group/project:printer/ipp@v0.3.1"),
		).toEqual({
			kind: "git",
			text: "https://gitlab.com/org/group/project:printer/ipp@v0.3.1",
			url: "https://gitlab.com/org/group/project",
			subdir: "printer/ipp",
			ref: "v0.3.1",
		});
		expect(
			parseSpecifier("https://gitlab.com/org/group/project"),
		).toMatchObject({
			url: "https://gitlab.com/org/group/project",
			subdir: undefined,
		});
	});

	it("keeps a port in the host and reads the colon after the repository path only", () => {
		expect(
			parseSpecifier("https://git.example.org:8443/team/plugin:sub"),
		).toMatchObject({
			url: "https://git.example.org:8443/team/plugin",
			subdir: "sub",
		});
	});

	it("rejects an empty subdirectory, an unsafe one and a URL without a repository path", () => {
		expect(() =>
			parseSpecifier("https://gitlab.com/org/group/project:"),
		).toThrow(/subdirectory after : is empty/);
		expect(() =>
			parseSpecifier("https://gitlab.com/org/group/project:a/../b"),
		).toThrow(/plain relative path/);
		expect(() =>
			parseSpecifier("https://gitlab.com/org/group/project:a//b"),
		).toThrow(/plain relative path/);
		expect(() => parseSpecifier("https://git.example.org/")).toThrow(
			/no repository path/,
		);
		expect(() => parseSpecifier("https://git.example.org:8443/")).toThrow(
			/no repository path/,
		);
		expect(() => parseSpecifier("https://git.example.org:8443")).toThrow(
			/no repository path/,
		);
	});

	it("rejects URLs with credentials, without a repository path, or with an empty ref", () => {
		expect(() => parseSpecifier("https://user:pw@git.example.org/a/b")).toThrow(
			/credentials/,
		);
		expect(() => parseSpecifier("https://git.example.org")).toThrow(
			/no repository path/,
		);
		expect(() => parseSpecifier("https://git.example.org/a/b@")).toThrow(
			/ref after @/,
		);
	});

	it("parses npm packages, scoped or not, with an optional range", () => {
		expect(parseSpecifier("npm:tingbok-budget")).toEqual({
			kind: "npm",
			text: "npm:tingbok-budget",
			name: "tingbok-budget",
			range: undefined,
		});
		expect(parseSpecifier("npm:tingbok-budget@^1.2.0")).toMatchObject({
			name: "tingbok-budget",
			range: "^1.2.0",
		});
		expect(parseSpecifier("npm:@acme/budget@1.2.0")).toMatchObject({
			name: "@acme/budget",
			range: "1.2.0",
		});
		expect(parseSpecifier("npm:@acme/budget")).toMatchObject({
			name: "@acme/budget",
			range: undefined,
		});
	});

	it("rejects npm specifiers without a name or with an empty range", () => {
		expect(() => parseSpecifier("npm:")).toThrow(/needs a package name/);
		expect(() => parseSpecifier("npm:@")).toThrow(/needs a package name/);
		expect(() => parseSpecifier("npm:budget@")).toThrow(
			/range after @ is empty/,
		);
	});

	it("parses a path, and refuses an empty one", () => {
		expect(parseSpecifier("path:../budget")).toEqual({
			kind: "path",
			text: "path:../budget",
			folder: "../budget",
		});
		expect(() => parseSpecifier("path:")).toThrow(/path: needs a folder/);
	});

	it("rejects anything else and names the accepted forms", () => {
		expect(() => parseSpecifier("budget")).toThrow(
			/expected path:<folder>, npm:<package>, github.com/,
		);
		expect(() => parseSpecifier("http://example.org/a/b")).toThrow(/expected/);
	});
});

describe("specFromLocalEntry", () => {
	it("reads a git entry with and without a ref", () => {
		expect(
			specFromLocalEntry({ git: "github.com/acme/budget", ref: "v1.2.0" }),
		).toMatchObject({
			kind: "git",
			url: "https://github.com/acme/budget.git",
			ref: "v1.2.0",
		});
		expect(specFromLocalEntry({ git: "github.com/acme/budget" })).toMatchObject(
			{
				kind: "git",
				ref: undefined,
			},
		);
	});

	it("reads an npm entry with and without a version", () => {
		expect(
			specFromLocalEntry({ npm: "tingbok-budget", version: "^1.0.0" }),
		).toMatchObject({
			kind: "npm",
			name: "tingbok-budget",
			range: "^1.0.0",
		});
		expect(specFromLocalEntry({ npm: "tingbok-budget" })).toMatchObject({
			kind: "npm",
			range: undefined,
		});
	});

	it("reads a path entry", () => {
		expect(specFromLocalEntry({ path: "../budget" })).toMatchObject({
			kind: "path",
			folder: "../budget",
		});
	});
});

describe("parseLsRemote", () => {
	it("takes the commit of a peeled tag and skips blank lines", () => {
		const output = [
			"aaa\trefs/tags/v1.1.0",
			"bbb\trefs/tags/v1.1.0^{}",
			"ccc\trefs/heads/main",
			"",
		].join("\n");
		expect(parseLsRemote(output)).toEqual([
			{ name: "refs/tags/v1.1.0", sha: "bbb" },
			{ name: "refs/heads/main", sha: "ccc" },
		]);
	});
});

describe("listRemoteRefs", () => {
	it("lists the tags and branches of a local remote", async () => {
		const { dir, second } = remote();
		const refs = await listRemoteRefs(dir);
		expect(refs).toContainEqual({
			name: "refs/tags/v1.0.0",
			sha: expect.any(String),
		});
		expect(refs).toContainEqual({ name: "refs/heads/main", sha: second });
		expect(refs.map((ref) => ref.name)).toContain("refs/heads/feature");
	});

	it("reports a remote that cannot be read", async () => {
		await expect(
			listRemoteRefs("/nonexistent/plugin-remote"),
		).rejects.toThrow();
	});

	it("runs the injected git runner with the ls-remote arguments", async () => {
		const calls: (readonly string[])[] = [];
		const refs = await listRemoteRefs(
			"https://example.invalid/p.git",
			async (args) => {
				calls.push(args);
				return "abc\trefs/heads/main\n";
			},
		);
		expect(calls).toEqual([
			["ls-remote", "--tags", "--heads", "https://example.invalid/p.git"],
		]);
		expect(refs).toEqual([{ name: "refs/heads/main", sha: "abc" }]);
	});
});

describe("resolveRef", () => {
	const { dir, first, second } = remote();
	let refs: Awaited<ReturnType<typeof listRemoteRefs>> = [];
	beforeAll(async () => {
		refs = await listRemoteRefs(dir);
	});

	it("takes the newest release tag for an omitted ref or latest, skipping pre-releases", () => {
		const newest = resolveRef(refs, undefined);
		expect(newest).toMatchObject({
			kind: "tag",
			tag: "v1.1.0",
			version: "1.1.0",
			reproducible: true,
		});
		expect(resolveRef(refs, "latest")).toEqual(newest);
	});

	it("uses the commit an annotated tag points to, not the tag object", () => {
		expect(resolveRef(refs, "v1.1.0")).toMatchObject({ commit: second });
		expect(resolveRef(refs, "v1.0.0")).toMatchObject({ commit: first });
	});

	it("takes a full commit SHA as it is", () => {
		expect(resolveRef(refs, second)).toEqual({
			kind: "commit",
			commit: second,
			reproducible: true,
		});
	});

	it("resolves a branch as not reproducible", () => {
		expect(resolveRef(refs, "main")).toEqual({
			kind: "branch",
			branch: "main",
			commit: second,
			reproducible: false,
		});
	});

	it("resolves a pre-release tag when it is named", () => {
		expect(resolveRef(refs, "v2.0.0-rc.1")).toMatchObject({
			kind: "tag",
			version: "2.0.0-rc.1",
		});
	});

	it("names the problem for a ref that is neither a tag nor a branch", () => {
		expect(() => resolveRef(refs, "no-such")).toThrow(
			/neither a tag nor a branch/,
		);
	});

	it("refuses an omitted ref in a repository without release tags", () => {
		const bare = refs.filter((ref) => !/v\d+\.\d+\.\d+$/.test(ref.name));
		expect(() => resolveRef(bare, undefined)).toThrow(
			/no release tag vX.Y.Z; name a ref/,
		);
	});

	it("ignores tags that are not release tags when choosing the newest", () => {
		const onlyNightly = [{ name: "refs/tags/nightly", sha: "x" }];
		expect(() => resolveRef(onlyNightly, "latest")).toThrow(/no release tag/);
	});
});

describe("the release tags of a plugin in a subdirectory", () => {
	const app = { name: "refs/tags/v1.4.0", sha: "app" };
	const refs = [
		app,
		{ name: "refs/tags/plugins/feeds/v0.9.0", sha: "feeds-old" },
		{ name: "refs/tags/plugins/feeds/v0.10.0", sha: "feeds-new" },
		{ name: "refs/tags/plugins/feeds/v1.0.0-rc.1", sha: "feeds-rc" },
		{ name: "refs/tags/plugins/chat/v2.0.0", sha: "chat" },
		{ name: "refs/heads/main", sha: "head" },
	];
	const feeds = "plugins/feeds";

	it("come before the repository's: the newest one for an omitted ref, and the named one", () => {
		const newest = {
			kind: "tag",
			tag: "plugins/feeds/v0.10.0",
			version: "0.10.0",
			commit: "feeds-new",
			reproducible: true,
		};
		expect(resolveRef(refs, undefined, feeds)).toEqual(newest);
		expect(resolveRef(refs, "latest", feeds)).toEqual(newest);
		expect(resolveRef(refs, "v0.9.0", feeds)).toMatchObject({
			tag: "plugins/feeds/v0.9.0",
			version: "0.9.0",
			commit: "feeds-old",
		});
	});

	it("may be written in full", () => {
		expect(resolveRef(refs, "plugins/feeds/v0.9.0", feeds)).toEqual(
			resolveRef(refs, "v0.9.0", feeds),
		);
	});

	it("fall back to the repository's tags and branches", () => {
		expect(resolveRef(refs, "v1.4.0", feeds)).toMatchObject({
			tag: "v1.4.0",
			version: "1.4.0",
			commit: "app",
		});
		expect(resolveRef(refs, undefined, "plugins/polls")).toMatchObject({
			tag: "v1.4.0",
		});
		expect(resolveRef(refs, "main", feeds)).toMatchObject({ kind: "branch" });
	});

	it("are not taken for the repository's own", () => {
		expect(newestReleaseTag(refs)).toMatchObject({ tag: "v1.4.0" });
		expect(newestReleaseTag(refs.slice(1))).toBeUndefined();
	});

	it("can be asked for without the fallback", () => {
		expect(newestTagUnder(refs, "plugins/chat/")).toMatchObject({
			tag: "plugins/chat/v2.0.0",
		});
		expect(newestTagUnder(refs, "plugins/polls/")).toBeUndefined();
	});
});

const facts: PluginFacts = {
	spec: "github.com/acme/budget@v1.2.0",
	id: "acme:budget",
	version: "1.2.0",
	apiVersion: "^1.0.0",
	tag: { tag: "v1.2.0", version: "1.2.0" },
	sdkVersion: "1.4.0",
	hasLockfile: true,
	dependencies: { "date-fns": "^4.0.0" },
};

describe("checkPlugin", () => {
	it("passes a plugin that meets every check", () => {
		expect(checkPlugin(facts)).toEqual([]);
	});

	it("names the plugin and the reason for each failed check", () => {
		const reasons = checkPlugin({
			...facts,
			id: "builtin:budget",
			version: "1.3.0",
			apiVersion: "^2.0.0",
			hasLockfile: false,
			dependencies: { "better-sqlite3": "^11.0.0" },
		});
		expect(reasons).toEqual([
			"plugin builtin:budget (github.com/acme/budget@v1.2.0): its namespace builtin is reserved for the built-in plugins",
			"plugin builtin:budget (github.com/acme/budget@v1.2.0): its manifest version 1.3.0 does not equal the tag v1.2.0",
			"plugin builtin:budget (github.com/acme/budget@v1.2.0): the release SDK 1.4.0 does not satisfy its apiVersion ^2.0.0",
			"plugin builtin:budget (github.com/acme/budget@v1.2.0): it has no committed package-lock.json",
			"plugin builtin:budget (github.com/acme/budget@v1.2.0): its runtime dependency better-sqlite3 cannot be bundled",
		]);
	});

	it("asks an npm package for the shrinkwrap npm publishes, and a git plugin for its package lock", () => {
		const spec = "npm:acme-budget@1.2.0";
		expect(
			checkPlugin({ ...facts, spec, tag: undefined, hasLockfile: false }),
		).toEqual([
			`plugin ${facts.id} (${spec}): it does not publish an npm-shrinkwrap.json`,
		]);
		expect(lockfileOf("npm").file).toBe("npm-shrinkwrap.json");
		expect(lockfileOf("git").file).toBe("package-lock.json");
	});

	it("rejects an apiVersion that is not a semver range", () => {
		expect(checkPlugin({ ...facts, apiVersion: "not a range" })).toEqual([
			`plugin ${facts.id} (${facts.spec}): its apiVersion not a range is not a semver range`,
		]);
	});

	it("skips the tag comparison for a plugin not resolved from a tag", () => {
		expect(checkPlugin({ ...facts, tag: undefined, version: "9.9.9" })).toEqual(
			[],
		);
	});

	it("accepts a tag written without its leading v", () => {
		const { version } = resolveRef(
			[{ name: "refs/tags/1.2.0", sha: "x" }],
			"1.2.0",
		) as TagSource;
		expect(checkPlugin({ ...facts, tag: { tag: "1.2.0", version } })).toEqual(
			[],
		);
	});
});
