/*
 * The update check of a pinned plugin: whether a newer release exists than the one a
 * specifier pins. The check reads the remote's refs and one commit's date; nothing is cloned and nothing
 * is installed. Git is injected, so tests run against a local repository.
 */
import semver from "semver";
import { type RemoteRef, newestReleaseTag, resolveRef } from "./sources.ts";

/** Runs one git command; `cwd` is the directory it runs in, when it is not the current one. */
export type GitRunner = (
	args: readonly string[],
	cwd?: string,
) => Promise<string>;

/** The outcome of checking one git pin. */
export type UpdateResult =
	| {
			status: "current" | "newer";
			/** The pinned version, or the pinned commit when the pin is a commit. */
			pinned: string;
			/** The newest release tag, `vX.Y.Z` or `<subdir>/vX.Y.Z`. */
			newest: string;
			/** The newest release's commit date (`YYYY-MM-DD`), or undefined when it cannot be read. */
			released: string | undefined;
	  }
	| {
			/** A branch, a non-release tag or a path that cannot be compared with a release. */
			status: "not-checked";
			reason: string;
	  };

/**
 * Compares a pinned git ref with the newest release tag of its remote.
 *
 * - An omitted ref or `latest` follows the newest release, so it is current by definition.
 * - A release tag `vX.Y.Z` (or a pre-release tag) is newer when the newest release is a higher version.
 * - A full commit SHA is current when the newest release tag points at that commit, otherwise newer.
 * - A branch, or a tag that is not `vX.Y.Z`, is reported as not checked.
 * - A plugin in a subdirectory with release tags of its own (`<subdir>/vX.Y.Z`) is compared with those.
 *
 * Throws when the remote has no release tag, or when the ref is neither a tag nor a branch.
 */
export async function checkUpdate(
	ref: string | undefined,
	refs: readonly RemoteRef[],
	releaseDate: (commit: string) => Promise<string | undefined>,
	subdir?: string,
): Promise<UpdateResult> {
	const newest = newestReleaseTag(refs, subdir);
	if (newest === undefined) {
		throw new Error("the repository has no release tag vX.Y.Z");
	}
	const released = await releaseDate(newest.commit);
	const current = (pinned: string): UpdateResult => ({
		status: "current",
		pinned,
		newest: newest.tag,
		released,
	});
	if (ref === undefined || ref === "latest") {
		return current(`${newest.tag} (latest)`);
	}
	const pinned = resolveRef(refs, ref, subdir);
	if (pinned.kind === "branch") {
		return {
			status: "not-checked",
			reason: `branch ${pinned.branch} is not a release`,
		};
	}
	if (pinned.kind === "commit") {
		if (pinned.commit === newest.commit) {
			return current(`commit ${pinned.commit.slice(0, 12)}`);
		}
		return {
			status: "newer",
			pinned: `commit ${pinned.commit.slice(0, 12)}`,
			newest: newest.tag,
			released,
		};
	}
	if (semver.valid(pinned.version) === null) {
		return {
			status: "not-checked",
			reason: `tag ${pinned.tag} is not a release tag vX.Y.Z`,
		};
	}
	if (semver.gt(newest.version, pinned.version)) {
		return {
			status: "newer",
			pinned: pinned.tag,
			newest: newest.tag,
			released,
		};
	}
	return current(pinned.tag);
}

/**
 * The commit date (`YYYY-MM-DD`) of one commit of a remote. It fetches that commit alone, at depth 1
 * with blobs filtered, into a bare repository the caller removes: no history and no working tree.
 * Returns undefined when the remote does not serve the commit.
 */
export async function commitDate(
	git: GitRunner,
	url: string,
	commit: string,
	scratch: string,
): Promise<string | undefined> {
	try {
		await git(["init", "-q", "--bare", scratch]);
		await git(
			["fetch", "-q", "--depth", "1", "--filter=blob:none", url, commit],
			scratch,
		);
		return (
			await git(["show", "-s", "--format=%cs", "FETCH_HEAD"], scratch)
		).trim();
	} catch {
		return undefined;
	}
}
