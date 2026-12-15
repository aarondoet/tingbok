/*
 * The pure parts of API keys: the secret's format, its hash, the permissions a key may
 * hold and its expiry. No database and no clock of its own; the service (`service.ts`) uses them.
 */
import { randomBytes } from "node:crypto";
import { defaultKeyHasher } from "@better-auth/api-key";
import type { ExpiryChoice } from "#lib/remote/api-keys.schema.ts";
import { Temporal } from "#lib/time/temporal.ts";

/** Every secret starts with this, so a leaked one is recognisable (and scanners can find it). */
export const KEY_PREFIX = "tbk_";

/** The characters of the secret kept as its `start`, shown in the list to tell keys apart. */
export const START_LENGTH = 12;

/** Permissions a key never holds: a key does not create or manage keys. */
export const NOT_FOR_KEYS: readonly string[] = [
	"core:token.manage",
	"core:token.create",
];

/** A new secret: the prefix and 256 random bits, base64url without padding. */
export function generateSecret(): string {
	return `${KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
}

/** The first characters of a secret, as stored and shown (`tbk_` and eight more). */
export function startOf(secret: string): string {
	return secret.slice(0, START_LENGTH);
}

/**
 * The stored hash of a secret: SHA-256, base64url without padding, the API-key plugin's hash. The
 * secret itself is never stored, so a database leak does not reveal a usable key.
 */
export async function hashSecret(secret: string): Promise<string> {
	return defaultKeyHasher(secret);
}

/**
 * Checks the permissions chosen for a key: at least one, no repeats, each one registered and not
 * one a key may never hold. Returns the list sorted, or the first problem found.
 */
export function checkScopes(
	scopes: readonly string[],
	isRegistered: (id: string) => boolean,
): { ok: true; scopes: string[] } | { ok: false; problem: ScopeProblem } {
	if (scopes.length === 0) return { ok: false, problem: "empty" };
	const unique = [...new Set(scopes)];
	if (unique.length !== scopes.length)
		return { ok: false, problem: "repeated" };
	for (const scope of unique) {
		if (NOT_FOR_KEYS.includes(scope))
			return { ok: false, problem: "not-for-keys" };
		if (!isRegistered(scope)) return { ok: false, problem: "unknown" };
	}
	return { ok: true, scopes: unique.sort() };
}

export type ScopeProblem = "empty" | "repeated" | "unknown" | "not-for-keys";

/**
 * When a key created at `now` expires, for the chosen preset. `until` is a calendar date in the
 * instance's zone: the key works through that whole day and expires at its end.
 */
export function expiryOf(options: {
	choice: ExpiryChoice;
	now: Temporal.Instant;
	/** The day the key stays valid through (`until` only). */
	until?: Temporal.PlainDate;
	timeZone: string;
}): Temporal.Instant | null {
	const { choice, now, until, timeZone } = options;
	if (choice === "none") return null;
	if (choice === "until") {
		if (!until) throw new RangeError("An until date is required");
		return until.add({ days: 1 }).toZonedDateTime(timeZone).toInstant();
	}
	return now.add({ hours: 24 * Number(choice) });
}

/** Whether an expiry lies in the future (a key that expired already is refused). */
export function isExpired(
	expiresAt: Temporal.Instant | null,
	now: Temporal.Instant,
): boolean {
	return (
		expiresAt !== null && expiresAt.epochMilliseconds <= now.epochMilliseconds
	);
}
