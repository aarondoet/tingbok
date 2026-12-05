import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { InvalidLinkError, InvalidKeyError } from "./errors.ts";
import { signLocalLink, verifyLocalLink } from "./links.ts";

const KEY = "test-link-key";
const now = Temporal.Instant.from("2026-06-01T12:00:00Z");
const later = Math.floor(now.epochMilliseconds / 1000) + 600;

function payloadOf(token: string): string {
	return token.split(".")[1]!;
}

function withPayload(token: string, claims: unknown): string {
	const [version, , signature] = token.split(".");
	const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
	return `${version}.${payload}.${signature}`;
}

describe("local links", () => {
	it("verifies a link it signed, before its expiry", () => {
		const token = signLocalLink("files/abc", later, KEY);
		expect(verifyLocalLink(token, now, KEY)).toBe("files/abc");
	});

	it("is expired at its expiry instant", () => {
		const token = signLocalLink("files/abc", later, KEY);
		const atExpiry = Temporal.Instant.fromEpochMilliseconds(later * 1000);
		expect(() => verifyLocalLink(token, atExpiry, KEY)).toThrow("Expired link");
	});

	it("rejects a link signed with another key", () => {
		const token = signLocalLink("files/abc", later, KEY);
		expect(() => verifyLocalLink(token, now, "another-key")).toThrow(
			InvalidLinkError,
		);
	});

	it("rejects a changed key in the payload (tampering)", () => {
		const token = signLocalLink("files/abc", later, KEY);
		const tampered = withPayload(token, { k: "files/other", e: later });
		expect(() => verifyLocalLink(tampered, now, KEY)).toThrow(
			"Bad link signature",
		);
	});

	it("rejects a changed expiry (tampering)", () => {
		const token = signLocalLink("files/abc", later, KEY);
		const tampered = withPayload(token, { k: "files/abc", e: later + 10_000 });
		expect(() => verifyLocalLink(tampered, now, KEY)).toThrow(
			"Bad link signature",
		);
	});

	it("rejects a signature of the wrong length", () => {
		const token = signLocalLink("files/abc", later, KEY);
		expect(() =>
			verifyLocalLink(`${token.split(".").slice(0, 2).join(".")}.AA`, now, KEY),
		).toThrow("Bad link signature");
	});

	it.each([
		["the wrong number of parts", "v1.onlyone"],
		["another version", "v2.a.b"],
	])("rejects %s without a signature check", (_name, token) => {
		expect(() => verifyLocalLink(token, now, KEY)).toThrow(InvalidLinkError);
	});

	it.each([
		["a payload that is not JSON", "not json"],
		["a payload that is not an object", "1"],
		["a payload that is null", "null"],
	])("rejects a correctly signed %s", (_name, text) => {
		const token = signPayloadText(text);
		expect(() => verifyLocalLink(token, now, KEY)).toThrow("Malformed link");
	});

	it("rejects claims of the wrong type", () => {
		const token = signLocalLink("files/abc", later, KEY);
		const wrong = withPayload(token, { k: 3, e: later });
		// Re-sign the wrong claims so that only the claim check can fail.
		const resigned = signRaw(wrong);
		expect(() => verifyLocalLink(resigned, now, KEY)).toThrow("Malformed link");
	});

	it("rejects a signed key that is not a valid storage key", () => {
		const token = signLocalLink("files/abc", later, KEY);
		const resigned = signRaw(withPayload(token, { k: "../etc", e: later }));
		expect(() => verifyLocalLink(resigned, now, KEY)).toThrow("Malformed link");
	});

	it("refuses to sign a key that is not valid", () => {
		expect(() => signLocalLink("../etc/passwd", later, KEY)).toThrow(
			InvalidKeyError,
		);
	});

	it("produces a payload with the key and expiry only", () => {
		const token = signLocalLink("files/abc", later, KEY);
		const claims = JSON.parse(
			Buffer.from(payloadOf(token), "base64url").toString("utf8"),
		);
		expect(claims).toEqual({ k: "files/abc", e: later });
	});
});

/** A token whose payload is the given text, signed with the test key. */
function signPayloadText(text: string): string {
	const payload = Buffer.from(text).toString("base64url");
	return signRaw(`v1.${payload}.`);
}

/** Signs the payload of a token with the test key, as signLocalLink does. */
function signRaw(token: string): string {
	const [version, payload] = token.split(".") as [string, string];
	const mac = createHmac("sha256", KEY)
		.update(`${version}.${payload}`)
		.digest("base64url");
	return `${version}.${payload}.${mac}`;
}
