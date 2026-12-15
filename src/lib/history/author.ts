/** The number of author styles the history's CSS defines. */
export const AUTHOR_STYLES = 6;

/**
 * The key an author is told apart by: a user's id, an API key's id, the server, or nobody known. An
 * API key is told apart by its id, and the key is never shown by its secret.
 */
export function authorKeyOf(
	author:
		| { kind: "user"; userId: string | null }
		| { kind: "system" }
		| { kind: "api"; keyId: string | null }
		| { kind: "unknown" },
): string {
	if (author.kind === "user") return `user:${author.userId ?? "deleted"}`;
	if (author.kind === "api") return `api:${author.keyId ?? "deleted"}`;
	return author.kind;
}

/** The style (0 to 5) of an author key: the same author always gets the same one. */
export function authorStyleOf(key: string): number {
	let hash = 0;
	for (const character of key) {
		hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
	}
	return hash % AUTHOR_STYLES;
}
