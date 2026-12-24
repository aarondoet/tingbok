/*
 * Plugin sources: the specifiers that the image builder and `plugins.local.ts`
 * accept, the resolution of a git ref to a commit, and the checks a plugin must pass before it is
 * compiled in. Parsing and resolution are pure; running git is injected, so tests use a local
 * repository as the remote.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import semver from "semver";

const execFileAsync = promisify(execFile);

/** A parsed plugin specifier. `text` is the specifier as written, for messages. */
export type PluginSpec =
	| {
			kind: "git";
			text: string;
			url: string;
			subdir: string | undefined;
			ref: string | undefined;
	  }
	| { kind: "npm"; text: string; name: string; range: string | undefined }
	| { kind: "path"; text: string; folder: string };

/** One entry of `plugins.local.ts`. */
export type LocalEntry =
	| { git: string; ref?: string }
	| { npm: string; version?: string }
	| { path: string };

/** A ref advertised by a remote: `refs/tags/<tag>` or `refs/heads/<branch>`, with its commit. */
export type RemoteRef = { name: string; sha: string };

/** A tag: its full name, and the version it names (without a subdirectory and the leading `v`). */
export type TagSource = {
	kind: "tag";
	tag: string;
	version: string;
	commit: string;
	reproducible: true;
};

/** The result of resolving a ref: what the build compiles and whether it is reproducible. */
export type ResolvedSource =
	| TagSource
	| { kind: "commit"; commit: string; reproducible: true }
	| { kind: "branch"; branch: string; commit: string; reproducible: false };

const GITHUB_PREFIX = "github.com/";
const HTTPS_PREFIX = "https://";
const RELEASE_NAME = /^v(\d+\.\d+\.\d+)$/;
const COMMIT_SHA = /^[0-9a-f]{40}$/;

/** Parses one specifier. Throws an error that quotes the specifier and states the problem. */
export function parseSpecifier(text: string): PluginSpec {
	if (text.startsWith("path:")) {
		const folder = text.slice("path:".length);
		if (folder === "") fail(text, "path: needs a folder");
		return { kind: "path", text, folder };
	}
	if (text.startsWith("npm:")) return parseNpm(text);
	if (text.startsWith(GITHUB_PREFIX)) return parseGithub(text);
	if (text.startsWith(HTTPS_PREFIX)) return parseUrl(text);
	return fail(
		text,
		"expected path:<folder>, npm:<package>, github.com/<owner>/<repo> or an https:// git URL",
	);
}

/** Converts an entry of `plugins.local.ts` into the specifier it stands for. */
export function specFromLocalEntry(entry: LocalEntry): PluginSpec {
	if ("path" in entry) return parseSpecifier(`path:${entry.path}`);
	if ("npm" in entry) {
		return parseSpecifier(
			entry.version === undefined
				? `npm:${entry.npm}`
				: `npm:${entry.npm}@${entry.version}`,
		);
	}
	return parseSpecifier(
		entry.ref === undefined ? entry.git : `${entry.git}@${entry.ref}`,
	);
}

function parseNpm(text: string): PluginSpec {
	const body = text.slice("npm:".length);
	// A scoped name starts with "@", so the range separator is the first "@" after it.
	const at = body.indexOf("@", 1);
	const name = at === -1 ? body : body.slice(0, at);
	const range = at === -1 ? undefined : body.slice(at + 1);
	if (name === "" || name === "@") fail(text, "npm: needs a package name");
	if (range === "") fail(text, "the range after @ is empty");
	return { kind: "npm", text, name, range };
}

function parseGithub(text: string): PluginSpec {
	const [path, ref] = splitRef(text, text.slice(GITHUB_PREFIX.length));
	const [owner, repo, ...rest] = path.split("/");
	if (!owner || !repo) {
		fail(text, "expected github.com/<owner>/<repo>[/<subdir>][@<ref>]");
	}
	return {
		kind: "git",
		text,
		url: `https://github.com/${owner}/${repo}.git`,
		subdir: plainSubdir(text, rest),
		ref,
	};
}

/**
 * A generic HTTPS URL names its repository in full, so a group path (`org/group/repo`) needs no
 * syntax of its own. A subdirectory follows a colon after the repository: `…/repo:printer/ipp`.
 */
function parseUrl(text: string): PluginSpec {
	const rest = text.slice(HTTPS_PREFIX.length);
	const [host] = rest.split("/");
	if (host?.includes("@"))
		fail(text, "credentials in the URL are not accepted");
	const [location, ref] = splitRef(text, rest);
	const slash = location.indexOf("/");
	if (slash === -1) fail(text, "the URL has no repository path");
	const colon = location.indexOf(":", slash);
	const repo = colon === -1 ? location : location.slice(0, colon);
	if (repo.length === slash + 1) fail(text, "the URL has no repository path");
	if (colon !== -1 && colon === location.length - 1)
		fail(text, "the subdirectory after : is empty");
	return {
		kind: "git",
		text,
		url: `${HTTPS_PREFIX}${repo}`,
		subdir: plainSubdir(
			text,
			colon === -1 ? [] : location.slice(colon + 1).split("/"),
		),
		ref,
	};
}

/** The subdirectory from its path parts, or undefined; `.`, `..` and empty parts are refused. */
function plainSubdir(
	text: string,
	parts: readonly string[],
): string | undefined {
	if (parts.length === 0) return undefined;
	if (parts.some((part) => part === "" || part === "." || part === "..")) {
		fail(text, "the subdirectory must be a plain relative path");
	}
	return parts.join("/");
}

/** Splits `<path>@<ref>` at the first "@"; a ref is never empty. */
function splitRef(text: string, body: string): [string, string | undefined] {
	const at = body.indexOf("@");
	if (at === -1) return [body, undefined];
	const ref = body.slice(at + 1);
	if (ref === "") fail(text, "the ref after @ is empty");
	return [body.slice(0, at), ref];
}

function fail(text: string, reason: string): never {
	throw new Error(`plugin specifier "${text}": ${reason}`);
}

/**
 * Parses the output of `git ls-remote --tags --heads`. A peeled tag (`<tag>^{}`) gives the commit
 * an annotated tag points to, so the tag's entry takes that commit.
 */
export function parseLsRemote(output: string): RemoteRef[] {
	const direct = new Map<string, string>();
	const peeled = new Map<string, string>();
	for (const line of output.split("\n")) {
		const [sha, name] = line.trim().split(/\s+/);
		if (!sha || !name) continue;
		if (name.endsWith("^{}")) peeled.set(name.slice(0, -3), sha);
		else direct.set(name, sha);
	}
	return [...direct].map(([name, sha]) => ({
		name,
		sha: peeled.get(name) ?? sha,
	}));
}

/** Lists a remote's tags and branches with `git ls-remote`; nothing is cloned. */
export async function listRemoteRefs(
	url: string,
	run: (args: readonly string[]) => Promise<string> = runGit,
): Promise<RemoteRef[]> {
	return parseLsRemote(await run(["ls-remote", "--tags", "--heads", url]));
}

async function runGit(args: readonly string[]): Promise<string> {
	const { stdout } = await execFileAsync("git", [...args], {
		maxBuffer: 1 << 24,
	});
	return stdout;
}

/**
 * Resolves a ref against a remote's refs. An omitted ref or `latest` is the newest release tag
 * `vX.Y.Z` (pre-releases are skipped). A full commit SHA is taken as it is. Any other name is a
 * tag, or failing that a branch, which is reported as not reproducible.
 *
 * A plugin in a subdirectory may have release tags of its own, `<subdir>/vX.Y.Z`, so that the
 * plugins of one repository are released independently. They come first: the ref `v1.2.0` is the tag
 * `<subdir>/v1.2.0` when it exists, otherwise the repository's tag `v1.2.0`.
 */
export function resolveRef(
	refs: readonly RemoteRef[],
	ref: string | undefined,
	subdir?: string,
): ResolvedSource {
	if (ref === undefined || ref === "latest") {
		const newest = newestReleaseTag(refs, subdir);
		if (newest === undefined) {
			throw new Error("the repository has no release tag vX.Y.Z; name a ref");
		}
		return newest;
	}
	if (COMMIT_SHA.test(ref))
		return { kind: "commit", commit: ref, reproducible: true };
	const names = subdir === undefined ? [ref] : [`${subdir}/${ref}`, ref];
	for (const name of names) {
		const tag = refs.find((entry) => entry.name === `refs/tags/${name}`);
		if (tag) return tagSource(name, tag.sha, subdir);
	}
	const branch = refs.find((entry) => entry.name === `refs/heads/${ref}`);
	if (branch)
		return {
			kind: "branch",
			branch: ref,
			commit: branch.sha,
			reproducible: false,
		};
	throw new Error(
		`ref "${ref}" is neither a tag nor a branch of the repository`,
	);
}

/**
 * The newest release tag of a remote (pre-releases are skipped), or undefined: of the subdirectory
 * (`<subdir>/vX.Y.Z`) when it has release tags of its own, otherwise of the repository (`vX.Y.Z`).
 */
export function newestReleaseTag(
	refs: readonly RemoteRef[],
	subdir?: string,
): TagSource | undefined {
	return (
		(subdir === undefined ? undefined : newestTagUnder(refs, `${subdir}/`)) ??
		newestTagUnder(refs, "")
	);
}

/** The newest release tag `<prefix>vX.Y.Z`, or undefined. */
export function newestTagUnder(
	refs: readonly RemoteRef[],
	prefix: string,
): TagSource | undefined {
	const start = `refs/tags/${prefix}`;
	const [newest] = refs
		.filter((entry) => entry.name.startsWith(start))
		.map(({ name, sha }) => ({
			sha,
			version: RELEASE_NAME.exec(name.slice(start.length))?.[1],
		}))
		.filter(
			(item): item is { sha: string; version: string } =>
				item.version !== undefined,
		)
		.sort((a, b) => semver.rcompare(a.version, b.version));
	return newest
		? {
				kind: "tag",
				tag: `${prefix}v${newest.version}`,
				version: newest.version,
				commit: newest.sha,
				reproducible: true,
			}
		: undefined;
}

/** A tag as a source; its version is its name without the subdirectory and the leading `v`. */
function tagSource(
	tag: string,
	commit: string,
	subdir: string | undefined,
): TagSource {
	const own = `${subdir}/`;
	return {
		kind: "tag",
		tag,
		version: (tag.startsWith(own) ? tag.slice(own.length) : tag).replace(
			/^v/,
			"",
		),
		commit,
		reproducible: true,
	};
}

/**
 * Runtime dependencies that cannot be bundled into the production build (native addons, and
 * packages that locate their own binaries or data files at run time). A plugin that declares one
 * fails the check. The list is the part of the dependency policy that can be tested.
 */
export const UNBUNDLEABLE_DEPENDENCIES: ReadonlySet<string> = new Set([
	"better-sqlite3",
	"bcrypt",
	"canvas",
	"playwright",
	"playwright-core",
	"sharp",
]);

/**
 * The lockfile a plugin must carry, and the reason given when it is missing. npm never publishes a
 * `package-lock.json`, so a registry package locks its dependencies with `npm-shrinkwrap.json`.
 */
export function lockfileOf(kind: PluginSpec["kind"]): {
	file: string;
	missing: string;
} {
	return kind === "npm"
		? {
				file: "npm-shrinkwrap.json",
				missing: "it does not publish an npm-shrinkwrap.json",
			}
		: {
				file: "package-lock.json",
				missing: "it has no committed package-lock.json",
			};
}

/** The facts about a plugin that its build checks read. */
export type PluginFacts = {
	/** The specifier as written, for the message. */
	spec: string;
	/** The manifest's plugin id (`<namespace>:<name>`). */
	id: string;
	/** The manifest's `version`. */
	version: string;
	/** The manifest's `apiVersion`, a semver range over the SDK version. */
	apiVersion: string;
	/** The tag the plugin was resolved from and the version it names, when it was resolved from a tag. */
	tag: Pick<TagSource, "tag" | "version"> | undefined;
	/** The release SDK's version. */
	sdkVersion: string;
	/** Whether the plugin folder holds the lockfile of its kind (`lockfileOf`). */
	hasLockfile: boolean;
	/** The plugin's runtime dependencies (name to range). */
	dependencies: Readonly<Record<string, string>>;
};

/**
 * The build checks of one plugin. Returns one message per failed check, each naming
 * the plugin and the reason; an empty list means the plugin passes.
 */
export function checkPlugin(facts: PluginFacts): string[] {
	const reasons: string[] = [];
	if (facts.id.split(":")[0] === "builtin") {
		reasons.push("its namespace builtin is reserved for the built-in plugins");
	}
	if (facts.tag !== undefined && facts.tag.version !== facts.version) {
		reasons.push(
			`its manifest version ${facts.version} does not equal the tag ${facts.tag.tag}`,
		);
	}
	if (semver.validRange(facts.apiVersion) === null) {
		reasons.push(`its apiVersion ${facts.apiVersion} is not a semver range`);
	} else if (!semver.satisfies(facts.sdkVersion, facts.apiVersion)) {
		reasons.push(
			`the release SDK ${facts.sdkVersion} does not satisfy its apiVersion ${facts.apiVersion}`,
		);
	}
	if (!facts.hasLockfile) {
		reasons.push(lockfileOf(parseSpecifier(facts.spec).kind).missing);
	}
	for (const name of Object.keys(facts.dependencies)) {
		if (UNBUNDLEABLE_DEPENDENCIES.has(name)) {
			reasons.push(`its runtime dependency ${name} cannot be bundled`);
		}
	}
	return reasons.map(
		(reason) => `plugin ${facts.id} (${facts.spec}): ${reason}`,
	);
}
