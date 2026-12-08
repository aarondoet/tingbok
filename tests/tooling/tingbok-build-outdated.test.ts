/*
 * `tingbok-build outdated` end to end: the command runs against a local repository that stands in for
 * the plugin's https remote (git's insteadOf maps the address), and its exit code is the contract.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REPO = resolve(import.meta.dirname, "../..");
const SCRIPT = join(REPO, "scripts/tingbok-build.ts");
const REMOTE = "https://example.invalid/plugin.git";
const GIT_ID = {
	GIT_AUTHOR_NAME: "t",
	GIT_AUTHOR_EMAIL: "t@example.invalid",
	GIT_COMMITTER_NAME: "t",
	GIT_COMMITTER_EMAIL: "t@example.invalid",
	GIT_COMMITTER_DATE: "2026-03-04T12:00:00Z",
};

function git(cwd: string, ...args: string[]): string {
	return execFileSync("git", args, {
		cwd,
		env: { ...process.env, ...GIT_ID },
		encoding: "utf8",
	}).trim();
}

let dir: string;
let work: string;
let first: string;

/** A repository with v1.0.0, v1.1.0 (newest release), v2.0.0-rc.1, `nightly` and the branch `feature`. */
beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), "outdated-remote-"));
	work = dir;
	git(dir, "init", "-q", "-b", "main");
	git(dir, "commit", "-q", "--allow-empty", "-m", "first");
	first = git(dir, "rev-parse", "HEAD");
	git(dir, "update-ref", "refs/tags/v1.0.0", first);
	git(dir, "commit", "-q", "--allow-empty", "-m", "second");
	const second = git(dir, "rev-parse", "HEAD");
	git(dir, "tag", "-a", "v1.1.0", "-m", "release 1.1.0");
	git(dir, "update-ref", "refs/tags/v2.0.0-rc.1", second);
	git(dir, "update-ref", "refs/tags/nightly", second);
	git(dir, "branch", "feature");
});

afterAll(() => {
	rmSync(work, { recursive: true, force: true });
});

/** Runs the command with the remote mapped to the local repository; `url` is the remote it reads. */
function outdated(...plugins: string[]) {
	const env = {
		...process.env,
		GIT_CONFIG_COUNT: "1",
		GIT_CONFIG_KEY_0: `url.file://${dir}.insteadOf`,
		GIT_CONFIG_VALUE_0: REMOTE,
		GIT_TERMINAL_PROMPT: "0",
	};
	const result = spawnSync(
		process.execPath,
		[SCRIPT, "outdated", ...plugins.flatMap((p) => ["--plugin", p])],
		{ cwd: REPO, env, encoding: "utf8" },
	);
	return { code: result.status, out: result.stdout, err: result.stderr };
}

describe("tingbok-build outdated", () => {
	it("exits 1 and names the newer release for an older release tag", () => {
		const result = outdated(`${REMOTE}@v1.0.0`);
		expect(result.code).toBe(1);
		expect(result.out).toMatch(
			/pinned v1\.0\.0, newest v1\.1\.0 \(released 2026-03-04\), a newer release exists/,
		);
	});

	it("exits 0 when the pinned release is the newest one", () => {
		const result = outdated(`${REMOTE}@v1.1.0`);
		expect(result.code).toBe(0);
		expect(result.out).toMatch(/pinned v1\.1\.0, newest v1\.1\.0 .*up to date/);
	});

	it("exits 0 for an omitted ref, which follows the newest release", () => {
		const result = outdated(REMOTE);
		expect(result.code).toBe(0);
		expect(result.out).toMatch(/pinned v1\.1\.0 \(latest\)/);
	});

	it("ignores a pre-release when it is the pinned tag", () => {
		const result = outdated(`${REMOTE}@v2.0.0-rc.1`);
		expect(result.code).toBe(0);
		expect(result.out).toMatch(/pinned v2\.0\.0-rc\.1, newest v1\.1\.0/);
	});

	it("reports a commit pin as newer when the newest release points elsewhere", () => {
		const result = outdated(`${REMOTE}@${first}`);
		expect(result.code).toBe(1);
		expect(result.out).toContain(`pinned commit ${first.slice(0, 12)}`);
	});

	it("reports a branch pin as not checked, without changing the exit code", () => {
		const result = outdated(`${REMOTE}@feature`, `${REMOTE}@v1.1.0`);
		expect(result.code).toBe(0);
		expect(result.out).toContain(
			`${REMOTE}@feature: not checked (branch feature is not a release)`,
		);
	});

	it("reports a folder and an npm package as not checked", () => {
		const result = outdated("path:./plugins/lib", "npm:tingbok-budget");
		expect(result.code).toBe(0);
		expect(result.out).toContain(
			"not checked (a folder on disk is not pinned)",
		);
		expect(result.out).toContain(
			"not checked (npm packages are not compared with git releases)",
		);
	});

	it("exits 2 for an unreachable repository, and an error wins over a newer release", () => {
		const unreachable = spawnSync(
			process.execPath,
			[
				SCRIPT,
				"outdated",
				"--plugin",
				"https://example.invalid/missing.git@v1.0.0",
				"--plugin",
				`${REMOTE}@v1.0.0`,
			],
			{
				cwd: REPO,
				env: {
					...process.env,
					GIT_CONFIG_COUNT: "1",
					GIT_CONFIG_KEY_0: `url.file://${dir}.insteadOf`,
					GIT_CONFIG_VALUE_0: REMOTE,
					GIT_TERMINAL_PROMPT: "0",
				},
				encoding: "utf8",
			},
		);
		expect(unreachable.status).toBe(2);
		expect(unreachable.stderr).toMatch(
			/tingbok-build outdated: Command failed/,
		);
		expect(unreachable.stdout).toMatch(/a newer release exists/);
	});

	it("exits 2 without any plugin, and for a specifier it cannot parse", () => {
		expect(outdated().code).toBe(2);
		const bad = outdated("github.com/acme");
		expect(bad.code).toBe(2);
		expect(bad.err).toMatch(/expected github\.com\/<owner>\/<repo>/);
	});
});
