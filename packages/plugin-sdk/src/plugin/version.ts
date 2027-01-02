/*
 * SemVer 2.0 versions and npm-style ranges with node-semver semantics: a pre-release version
 * satisfies a range only if a comparator of the range names the same `major.minor.patch` with a
 * pre-release tag.
 */
// The functions one by one: the package's index would bring all of them into every page.
import compare from "semver/functions/compare.js";
import inc from "semver/functions/inc.js";
import satisfies from "semver/functions/satisfies.js";
import valid from "semver/functions/valid.js";
import validRange from "semver/ranges/valid.js";

/** The grammar of semver.org: strict, so no leading `v`, no `1.4` and no leading zeros. */
const SEMVER_2_0 =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

/** Whether `version` is a valid SemVer 2.0 version (no leading `v`, no loose forms). */
export function isValidVersion(version: unknown): version is string {
	return (
		typeof version === "string" &&
		SEMVER_2_0.test(version) &&
		valid(version) !== null
	);
}

/** Whether `range` is a valid npm-style range (`^`, `~`, comparators, hyphen ranges, `||`, `*`). */
export function isValidRange(range: unknown): range is string {
	return typeof range === "string" && validRange(range) !== null;
}

/**
 * Whether `version` satisfies `range`. An invalid version or range satisfies nothing, so a bad
 * value never lets a plugin start.
 */
export function satisfiesRange(version: string, range: string): boolean {
	return isValidVersion(version) && isValidRange(range)
		? satisfies(version, range)
		: false;
}

/** Orders two valid versions (`-1`, `0`, `1`), for sorting and for picking the newest. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
	return compare(a, b);
}

/** The version `bump` levels up: used by the public-API check to say which bump is needed. */
export function bumpVersion(
	version: string,
	bump: "major" | "minor" | "patch",
): string {
	const next = inc(version, bump);
	if (next === null) {
		throw new TypeError(`"${version}" is not a valid version`);
	}
	return next;
}
