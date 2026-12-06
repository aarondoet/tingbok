/*
 * SemVer 2.0 versions and npm-style ranges with node-semver semantics: a pre-release version
 * satisfies a range only if a comparator of the range names the same `major.minor.patch` with a
 * pre-release tag.
 */
import semver from "semver";

/** The grammar of semver.org: strict, so no leading `v`, no `1.4` and no leading zeros. */
const SEMVER_2_0 =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/** Whether `version` is a valid SemVer 2.0 version (no leading `v`, no loose forms). */
export function isValidVersion(version: unknown): version is string {
	return (
		typeof version === "string" &&
		SEMVER_2_0.test(version) &&
		semver.valid(version) !== null
	);
}

/** Whether `range` is a valid npm-style range (`^`, `~`, comparators, hyphen ranges, `||`, `*`). */
export function isValidRange(range: unknown): range is string {
	return typeof range === "string" && semver.validRange(range) !== null;
}

/**
 * Whether `version` satisfies `range`. An invalid version or range satisfies nothing, so a bad
 * value never lets a plugin start.
 */
export function satisfiesRange(version: string, range: string): boolean {
	return isValidVersion(version) && isValidRange(range)
		? semver.satisfies(version, range)
		: false;
}

/** Orders two valid versions (`-1`, `0`, `1`), for sorting and for picking the newest. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
	return semver.compare(a, b);
}

/** The version `bump` levels up: used by the public-API check to say which bump is needed. */
export function bumpVersion(
	version: string,
	bump: "major" | "minor" | "patch",
): string {
	const next = semver.inc(version, bump);
	if (next === null) {
		throw new TypeError(`"${version}" is not a valid version`);
	}
	return next;
}
