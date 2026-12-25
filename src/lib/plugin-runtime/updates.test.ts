import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { listRemoteRefs } from "./sources.ts";
import { checkUpdate, commitDate, type GitRunner } from "./updates.ts";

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

/** The real git runner, for tests against a local repository. */
const run: GitRunner = async (args, cwd) =>
	execFileSync("git", [...args], {
		cwd,
		env,
		encoding: "utf8",
	});

/**
 * A local remote with: v1.0.0 (lightweight), v1.1.0 (annotated, newest release), v2.0.0-rc.1 (a
 * pre-release), `nightly` (not a release), and the branch `feature`.
 */
function remote() {
	const dir = mkdtempSync(join(tmpdir(), "update-remote-"));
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

const dates = async (commit: string) => (commit ? "2026-03-04" : undefined);

describe("checkUpdate", () => {
	const fixture = remote();
	const refs = () => listRemoteRefs(fixture.dir, (args) => run(args));
	const extra: string[] = [];
	afterAll(() => {
		for (const dir of [fixture.dir, ...extra])
			rmSync(dir, { recursive: true, force: true });
	});

	it("follows the newest release for an omitted ref or latest, and is current", async () => {
		for (const ref of [undefined, "latest"]) {
			expect(await checkUpdate(ref, await refs(), dates)).toEqual({
				status: "current",
				pinned: "v1.1.0 (latest)",
				newest: "v1.1.0",
				released: "2026-03-04",
			});
		}
	});

	it("reports the same release tag as current", async () => {
		expect(await checkUpdate("v1.1.0", await refs(), dates)).toEqual({
			status: "current",
			pinned: "v1.1.0",
			newest: "v1.1.0",
			released: "2026-03-04",
		});
	});

	it("reports an older release tag as newer", async () => {
		expect(await checkUpdate("v1.0.0", await refs(), dates)).toEqual({
			status: "newer",
			pinned: "v1.0.0",
			newest: "v1.1.0",
			released: "2026-03-04",
		});
	});

	it("ignores a pre-release when it is the pinned tag: a stable release newer than it is still newer", async () => {
		expect(await checkUpdate("v2.0.0-rc.1", await refs(), dates)).toMatchObject(
			{ status: "current", pinned: "v2.0.0-rc.1" },
		);
	});

	it("compares a pinned commit by the commit the newest release points at", async () => {
		expect(await checkUpdate(fixture.first, await refs(), dates)).toMatchObject(
			{ status: "newer", pinned: `commit ${fixture.first.slice(0, 12)}` },
		);
		const newestCommit = (await refs()).find(
			(entry) => entry.name === "refs/tags/v1.1.0",
		)!.sha;
		expect(await checkUpdate(newestCommit, await refs(), dates)).toMatchObject({
			status: "current",
		});
	});

	it("reports a branch pin and a non-release tag as not checked", async () => {
		expect(await checkUpdate("feature", await refs(), dates)).toEqual({
			status: "not-checked",
			reason: "branch feature is not a release",
		});
		expect(await checkUpdate("nightly", await refs(), dates)).toEqual({
			status: "not-checked",
			reason: "tag nightly is not a release tag vX.Y.Z",
		});
	});

	it("fails when the ref is neither a tag nor a branch, or the remote has no release", async () => {
		await expect(checkUpdate("v9.9.9", await refs(), dates)).rejects.toThrow(
			/neither a tag nor a branch/,
		);
		const empty = remote();
		extra.push(empty.dir);
		git(empty.dir, "update-ref", "-d", "refs/tags/v1.0.0");
		git(empty.dir, "update-ref", "-d", "refs/tags/v1.1.0");
		await expect(
			checkUpdate(
				undefined,
				await listRemoteRefs(empty.dir, (args) => run(args)),
				dates,
			),
		).rejects.toThrow(/no release tag/);
	});

	it("compares a plugin in a subdirectory with its own release tags", async () => {
		const own = [
			...(await refs()),
			{ name: "refs/tags/plugins/lib/v0.1.0", sha: fixture.first },
			{ name: "refs/tags/plugins/lib/v0.2.0", sha: fixture.second },
		];
		expect(await checkUpdate("v0.1.0", own, dates, "plugins/lib")).toEqual({
			status: "newer",
			pinned: "plugins/lib/v0.1.0",
			newest: "plugins/lib/v0.2.0",
			released: "2026-03-04",
		});
		expect(
			await checkUpdate("v0.2.0", own, dates, "plugins/lib"),
		).toMatchObject({ status: "current" });
		// Without a subdirectory, those tags are not the repository's releases.
		expect(await checkUpdate("v1.1.0", own, dates)).toMatchObject({
			status: "current",
			newest: "v1.1.0",
		});
	});

	it("reports an unknown release date as undefined", async () => {
		expect(
			await checkUpdate("v1.0.0", await refs(), async () => undefined),
		).toMatchObject({ status: "newer", released: undefined });
	});
});

describe("commitDate", () => {
	it("reads the date of one commit of a remote through a shallow, blobless fetch", async () => {
		const { dir, second } = remote();
		const scratch = join(
			mkdtempSync(join(tmpdir(), "update-date-")),
			"repo.git",
		);
		try {
			expect(await commitDate(run, dir, second, scratch)).toBe("2026-03-04");
		} finally {
			rmSync(scratch, { recursive: true, force: true });
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("returns undefined when the commit is not served", async () => {
		const { dir } = remote();
		const scratch = join(
			mkdtempSync(join(tmpdir(), "update-date-")),
			"repo.git",
		);
		try {
			expect(
				await commitDate(run, dir, "0".repeat(40), scratch),
			).toBeUndefined();
		} finally {
			rmSync(scratch, { recursive: true, force: true });
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
