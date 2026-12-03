/**
 * Reading the user's groups and profile from the provider's claims (an access token, an ID token
 * or a userinfo response, already verified by the caller). Group names are taken verbatim: exact,
 * case-sensitive, never normalised.
 */

export type Claims = Record<string, unknown>;

/**
 * The groups claim: the groups, or why there are none. `absent`: the claim is not there.
 * `malformed`: it is neither a string nor an array of strings. `overage`: the provider replaced it
 * by a reference (Entra ID's group overage), which is not supported.
 */
export type GroupsClaim =
	| { kind: "groups"; groups: string[] }
	| { kind: "missing"; reason: "absent" | "malformed" | "overage" };

/**
 * The value at `path` in `claims`: a claim whose whole name is `path` first (names such as
 * `https://example.org/groups` contain dots), otherwise the dotted path into nested objects
 * (`realm_access.roles`).
 */
export function readClaim(claims: Claims, path: string): unknown {
	if (Object.hasOwn(claims, path)) return claims[path];
	let value: unknown = claims;
	for (const part of path.split(".")) {
		if (typeof value !== "object" || value === null || Array.isArray(value)) {
			return undefined;
		}
		if (!Object.hasOwn(value, part)) return undefined;
		value = (value as Claims)[part];
	}
	return value;
}

/**
 * The groups in the claim at `path`. An array of strings is expected; a single string counts as
 * one group. Duplicates are dropped and the order is kept.
 */
export function groupsFromClaims(claims: Claims, path: string): GroupsClaim {
	const value = readClaim(claims, path);
	if (value === undefined || value === null) {
		return {
			kind: "missing",
			reason: hasOverage(claims, path) ? "overage" : "absent",
		};
	}
	if (typeof value === "string") return { kind: "groups", groups: [value] };
	if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
		return { kind: "groups", groups: [...new Set(value as string[])] };
	}
	return { kind: "missing", reason: "malformed" };
}

/** Whether the provider moved the claim elsewhere (`_claim_names`, as Entra ID does on overage). */
function hasOverage(claims: Claims, path: string): boolean {
	const names = claims._claim_names;
	return typeof names === "object" && names !== null && path in names;
}

/** The profile fields the app keeps in step with the provider. */
export type Profile = {
	name: string | undefined;
	email: string | undefined;
	username: string | undefined;
};

/** The name, email and `preferred_username` claims, where they are non-empty strings. */
export function profileFromClaims(claims: Claims): Profile {
	const text = (value: unknown) =>
		typeof value === "string" && value.trim() !== "" ? value : undefined;
	return {
		name: text(claims.name),
		email: text(claims.email),
		username: text(claims.preferred_username),
	};
}
