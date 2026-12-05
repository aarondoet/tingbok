/*
 * Signed links for the local adapter (ADR 0026): `v1.<payload>.<mac>`, where the payload is the
 * base64url JSON of the storage key (`k`) and the expiry in epoch seconds (`e`), and the MAC is
 * HMAC-SHA-256 over `v1.<payload>` with the link key. A link needs no storage access to verify.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Temporal } from "#lib/time/temporal.ts";
import { InvalidLinkError } from "./errors.ts";
import { assertValidKey } from "./keys.ts";

const VERSION = "v1";

/** A link to `key` that is valid until `expiresAt` (epoch seconds). */
export function signLocalLink(
	key: string,
	expiresAt: number,
	linkKey: string,
): string {
	assertValidKey(key);
	const payload = Buffer.from(
		JSON.stringify({ k: key, e: expiresAt }),
	).toString("base64url");
	return `${VERSION}.${payload}.${mac(payload, linkKey)}`;
}

/**
 * The storage key of a valid, unexpired link. Throws `InvalidLinkError` for anything else: a
 * malformed link, another version, a wrong signature or an expired link.
 */
export function verifyLocalLink(
	token: string,
	now: Temporal.Instant,
	linkKey: string,
): string {
	const parts = token.split(".");
	if (parts.length !== 3 || parts[0] !== VERSION) {
		throw new InvalidLinkError("Malformed link");
	}
	const [, payload = "", signature = ""] = parts;
	const expected = Buffer.from(mac(payload, linkKey), "base64url");
	const given = Buffer.from(signature, "base64url");
	if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
		throw new InvalidLinkError("Bad link signature");
	}
	const claims = parseClaims(payload);
	if (Math.floor(now.epochMilliseconds / 1000) >= claims.e) {
		throw new InvalidLinkError("Expired link");
	}
	try {
		assertValidKey(claims.k);
	} catch {
		throw new InvalidLinkError("Malformed link");
	}
	return claims.k;
}

function mac(payload: string, linkKey: string): string {
	return createHmac("sha256", linkKey)
		.update(`${VERSION}.${payload}`)
		.digest("base64url");
}

function parseClaims(payload: string): { k: string; e: number } {
	let claims: unknown;
	try {
		claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
	} catch {
		throw new InvalidLinkError("Malformed link");
	}
	const k = (claims as { k?: unknown } | null)?.k;
	const e = (claims as { e?: unknown } | null)?.e;
	if (typeof k !== "string" || typeof e !== "number") {
		throw new InvalidLinkError("Malformed link");
	}
	return { k, e };
}
