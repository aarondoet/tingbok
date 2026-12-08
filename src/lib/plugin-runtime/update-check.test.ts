import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PluginSourceRecord } from "./builder.ts";
import {
	checkPlugins,
	pluginSourcesPath,
	readPluginSources,
} from "./update-check.ts";

const env = {
	...process.env,
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.invalid",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.invalid",
	GIT_COMMITTER_DATE: "2026-03-04T12:00:00Z",
};

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
}

let remote: string;
let first: string;
const scratch: string[] = [];

/** A local repository standing in for a plugin's remote: v1.0.0 and v1.1.0 (newest), a branch. */
beforeAll(() => {
	remote = mkdtempSync(join(tmpdir(), "update-check-remote-"));
	git(remote, "init", "-q", "-b", "main");
	git(remote, "commit", "-q", "--allow-empty", "-m", "first");
	first = git(remote, "rev-parse", "HEAD");
	git(remote, "update-ref", "refs/tags/v1.0.0", first);
	git(remote, "commit", "-q", "--allow-empty", "-m", "second");
	git(remote, "tag", "-a", "v1.1.0", "-m", "release 1.1.0");
	git(remote, "branch", "feature");
});

afterAll(() => {
	for (const dir of [remote, ...scratch])
		rmSync(dir, { recursive: true, force: true });
});

function gitRecord(
	ref: string | undefined,
): Extract<PluginSourceRecord, { source: "git" }> {
	return {
		source: "git",
		specifier: `${remote}${ref === undefined ? "" : `@${ref}`}`,
		url: remote,
		subdir: undefined,
		ref,
		tag: undefined,
		commit: first,
		reproducible: true,
	};
}

describe("readPluginSources", () => {
	it("reads no plugins when the record is missing, as in development", () => {
		expect(readPluginSources("/nonexistent/plugin-sources.json")).toEqual([]);
	});

	it("reads the records the builder wrote and refuses anything else", () => {
		const records: PluginSourceRecord[] = [
			{
				source: "npm",
				specifier: "npm:tingbok-budget",
				name: "tingbok-budget",
				range: undefined,
			},
		];
		expect(
			readPluginSources("x", () =>
				JSON.stringify({ version: 1, plugins: records }),
			),
		).toEqual(records);
		expect(() =>
			readPluginSources("x", () => JSON.stringify({ version: 2, plugins: [] })),
		).toThrow(/is not a plugin sources record/);
		expect(() => readPluginSources("x", () => "not json")).toThrow(SyntaxError);
	});

	it("throws for an unreadable file that is not missing", () => {
		expect(() =>
			readPluginSources("x", () => {
				throw Object.assign(new Error("denied"), { code: "EACCES" });
			}),
		).toThrow("denied");
	});

	it("reads from build/ beside the running server by default", () => {
		expect(pluginSourcesPath("/app")).toBe("/app/build/plugin-sources.json");
	});
});

describe("checkPlugins", () => {
	it("stores a newer release, a current pin, a branch and an npm package", async () => {
		const rows = await checkPlugins(
			[
				gitRecord("v1.0.0"),
				gitRecord("v1.1.0"),
				gitRecord("feature"),
				{
					source: "npm",
					specifier: "npm:tingbok-budget",
					name: "tingbok-budget",
					range: undefined,
				},
			],
			{ scratch: () => mkdtempSync(join(tmpdir(), "update-check-scratch-")) },
		);
		expect(rows.map((row) => [row.status, row.newest])).toEqual([
			["newer", "v1.1.0"],
			["current", "v1.1.0"],
			["not-checked", undefined],
			["not-checked", undefined],
		]);
		expect(rows[0]).toMatchObject({
			specifier: `${remote}@v1.0.0`,
			pinned: "v1.0.0",
			released: "2026-03-04",
			detail: undefined,
		});
		expect(rows[2]!.detail).toBe("branch feature is not a release");
		expect(rows[3]!.detail).toBe(
			"npm packages are not compared with git releases",
		);
	});

	it("stores an error for an unreachable repository and checks the others", async () => {
		const missing: PluginSourceRecord = {
			...gitRecord("v1.0.0"),
			specifier: "missing@v1.0.0",
			url: join(remote, "does-not-exist"),
		};
		const rows = await checkPlugins([missing, gitRecord("v1.0.0")]);
		expect(rows[0]).toMatchObject({
			specifier: "missing@v1.0.0",
			status: "error",
		});
		expect(rows[0]!.detail).toMatch(/does-not-exist|not|fatal/i);
		expect(rows[1]!.status).toBe("newer");
	});

	it("uses the given git runner and removes its scratch folder", async () => {
		const dir = mkdtempSync(join(tmpdir(), "update-check-own-"));
		const calls: string[] = [];
		const rows = await checkPlugins([gitRecord("v1.0.0")], {
			git: async (args, cwd) => {
				calls.push(args[0]!);
				return execFileSync("git", [...args], { cwd, env, encoding: "utf8" });
			},
			scratch: () => dir,
		});
		expect(rows[0]!.status).toBe("newer");
		expect(calls).toContain("ls-remote");
		expect(calls).toContain("init");
		expect(existsSync(dir)).toBe(false);
	});
});
