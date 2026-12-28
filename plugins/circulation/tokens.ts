/*
 * The personal links of voters without an account. The random token of a link says who votes. The database finds it by
 * its hash, and holds the token itself only sealed, for the reminders.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Secrets } from "@tingbok/plugin-sdk";

const scopeOf = (participantId: string) => `participant:${participantId}`;

export const tokenHashOf = (token: string): string =>
	createHash("sha256").update(token, "utf8").digest("hex");

/** A new token, as the row of its voter keeps it. */
export function newToken(secrets: Secrets, participantId: string) {
	const token = randomBytes(24).toString("base64url");
	return {
		token: secrets.seal(token, scopeOf(participantId)),
		tokenHash: tokenHashOf(token),
	};
}

export const openToken = (
	secrets: Secrets,
	{ id, token }: { id: string; token: string },
): string => secrets.open(token, scopeOf(id));
