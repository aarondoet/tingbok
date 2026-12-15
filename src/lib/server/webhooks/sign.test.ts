import { describe, expect, it } from "vitest";
import {
	generateWebhookSecret,
	SIGNATURE_TOLERANCE_SECONDS,
	signBody,
	verifySignature,
	WEBHOOK_SECRET_PREFIX,
} from "./sign.ts";

const secret = "whsec_test";
const body = '{"id":"e1","type":"protocol.created"}';
const now = 1_800_000_000;

/** What a receiver sees for a delivery sent at `timestamp`. */
function received(timestamp = now, payload = body) {
	return {
		secret,
		timestamp: String(timestamp),
		body: payload,
		signature: signBody(secret, timestamp, payload),
		now,
	};
}

describe("the webhook signature", () => {
	it("signs the timestamp and the exact body", () => {
		expect(signBody(secret, now, body)).toMatch(/^sha256=[0-9a-f]{64}$/);
		expect(signBody(secret, now, body)).toBe(signBody(secret, now, body));
		expect(signBody(secret, now, body)).not.toBe(
			signBody(secret, now + 1, body),
		);
		expect(signBody(secret, now, body)).not.toBe(
			signBody(secret, now, `${body} `),
		);
		expect(signBody("other", now, body)).not.toBe(signBody(secret, now, body));
	});

	it("accepts a genuine, fresh request", () => {
		expect(verifySignature(received())).toBe(true);
	});

	it("accepts a timestamp exactly at the tolerance, in both directions", () => {
		expect(
			verifySignature({
				...received(now - SIGNATURE_TOLERANCE_SECONDS),
				now,
			}),
		).toBe(true);
		expect(
			verifySignature({
				...received(now + SIGNATURE_TOLERANCE_SECONDS),
				now,
			}),
		).toBe(true);
	});

	it("refuses a timestamp outside the tolerance (replay of an old request)", () => {
		expect(
			verifySignature({
				...received(now - SIGNATURE_TOLERANCE_SECONDS - 1),
				now,
			}),
		).toBe(false);
		expect(
			verifySignature({
				...received(now + SIGNATURE_TOLERANCE_SECONDS + 1),
				now,
			}),
		).toBe(false);
	});

	it("honours a receiver's own tolerance", () => {
		expect(
			verifySignature({ ...received(now - 60), now, toleranceSeconds: 30 }),
		).toBe(false);
	});

	it("refuses a changed body, a wrong secret or a changed timestamp header", () => {
		expect(verifySignature({ ...received(), body: `${body}x` })).toBe(false);
		expect(verifySignature({ ...received(), secret: "other" })).toBe(false);
		expect(verifySignature({ ...received(), timestamp: String(now + 1) })).toBe(
			false,
		);
	});

	it("refuses a malformed timestamp or signature without throwing", () => {
		expect(verifySignature({ ...received(), timestamp: "12a" })).toBe(false);
		expect(verifySignature({ ...received(), timestamp: "" })).toBe(false);
		expect(verifySignature({ ...received(), signature: "sha256=00" })).toBe(
			false,
		);
	});

	it("generates secrets with the prefix and enough entropy", () => {
		const first = generateWebhookSecret();
		expect(first.startsWith(WEBHOOK_SECRET_PREFIX)).toBe(true);
		expect(first.length).toBeGreaterThan(40);
		expect(generateWebhookSecret()).not.toBe(first);
	});
});
