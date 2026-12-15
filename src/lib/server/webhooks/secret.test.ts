import { describe, expect, it } from "vitest";
import { SecretOpenError } from "../../plugin-runtime/settings-secrets.ts";
import { openWebhookSecret, sealWebhookSecret } from "./secret.ts";
import { secretKeyOf } from "./deliver.ts";

const key = secretKeyOf(new Uint8Array(32).fill(3));
const endpoint = "0194f0a0-0000-7000-8000-000000000001";
const other = "0194f0a0-0000-7000-8000-000000000002";

describe("the sealed webhook secret", () => {
	it("opens for the endpoint it was sealed for", () => {
		const sealed = sealWebhookSecret(
			key,
			endpoint,
			"whsec_abc",
			new Uint8Array(12),
		);
		expect(sealed).not.toContain("whsec_abc");
		expect(openWebhookSecret(key, endpoint, sealed)).toBe("whsec_abc");
	});

	it("does not open for another endpoint, or with another key", () => {
		const sealed = sealWebhookSecret(key, endpoint, "whsec_abc");
		expect(() => openWebhookSecret(key, other, sealed)).toThrow(
			SecretOpenError,
		);
		expect(() =>
			openWebhookSecret(secretKeyOf(new Uint8Array(32)), endpoint, sealed),
		).toThrow(SecretOpenError);
	});

	it("derives a key of 32 bytes from the settings key, distinct from it", () => {
		expect(key.byteLength).toBe(32);
		expect(Buffer.from(key).equals(Buffer.alloc(32, 3))).toBe(false);
	});
});
