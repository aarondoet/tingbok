/*
 * The personal links of people without an account, and the shared link of a poll. The random token of a link says who
 * answers. The database finds it by its hash, and holds the token itself only sealed: for the reminders, and to show
 * the shared link again.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Secrets } from "@tingbok/plugin-sdk";

const scopeOf = (id: string) => `link:${id}`;

export const tokenHashOf = (token: string): string =>
	createHash("sha256").update(token, "utf8").digest("hex");

/** A new token, as the row of its participant or its poll keeps it. */
export function newToken(secrets: Secrets, id: string) {
	const token = randomBytes(24).toString("base64url");
	return {
		plain: token,
		stored: {
			token: secrets.seal(token, scopeOf(id)),
			tokenHash: tokenHashOf(token),
		},
	};
}

/** The token of a row; undefined for one without a link. */
export const openToken = (
	secrets: Secrets,
	{ id, token }: { id: string; token: string | null },
): string | undefined =>
	token === null ? undefined : secrets.open(token, scopeOf(id));
