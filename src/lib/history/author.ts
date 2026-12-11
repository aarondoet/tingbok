/** The number of author styles the history's CSS defines. */
export const AUTHOR_STYLES = 6;

/** The key an author is told apart by: a user's id, the server, or nobody known. */
export function authorKeyOf(
	author:
		| { kind: "user"; userId: string | null }
		| { kind: "system" }
		| { kind: "unknown" },
): string {
	return author.kind === "user"
		? `user:${author.userId ?? "deleted"}`
		: author.kind;
}

/** The style (0 to 5) of an author key: the same author always gets the same one. */
export function authorStyleOf(key: string): number {
	let hash = 0;
	for (const character of key) {
		hash = (hash * 31 + character.codePointAt(0)!) >>> 0;
	}
	return hash % AUTHOR_STYLES;
}
