/*
 * The webhook signature (§10.7): `X-Signature: sha256=<HMAC-SHA256(secret, timestamp + "." + body)>`
 * with the body's exact bytes and `X-Timestamp` in Unix seconds. A receiver recomputes it and refuses
 * a timestamp outside the tolerance, which limits how long a captured request can be replayed.
 * Receivers deduplicate on `X-Event-Id`. This module is pure; the delivery and the receiver test use it.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** The receiver's tolerance for a timestamp, in seconds (decided 2026-12-15). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/** Every generated secret starts with this, so a leaked one is recognisable. */
export const WEBHOOK_SECRET_PREFIX = "whsec_";

/** A new endpoint secret: the prefix and 256 random bits, base64url. */
export function generateWebhookSecret(): string {
	return `${WEBHOOK_SECRET_PREFIX}${randomBytes(32).toString("base64url")}`;
}

/** The `X-Signature` value for a body sent at `timestamp` (Unix seconds). */
export function signBody(
	secret: string,
	timestamp: number,
	body: string,
): string {
	const mac = createHmac("sha256", secret)
		.update(`${timestamp}.${body}`)
		.digest("hex");
	return `sha256=${mac}`;
}

/**
 * Whether a received request is genuine and fresh: the signature matches the body and the timestamp,
 * and the timestamp lies within the tolerance of `now` (Unix seconds).
 */
export function verifySignature({
	secret,
	timestamp,
	body,
	signature,
	now,
	toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS,
}: {
	secret: string;
	timestamp: string;
	body: string;
	signature: string;
	now: number;
	toleranceSeconds?: number;
}): boolean {
	const sent = Number(timestamp);
	if (!/^\d+$/.test(timestamp) || !Number.isFinite(sent)) return false;
	if (Math.abs(now - sent) > toleranceSeconds) return false;
	const expected = Buffer.from(signBody(secret, sent, body));
	const given = Buffer.from(signature);
	return expected.length === given.length && timingSafeEqual(expected, given);
}
