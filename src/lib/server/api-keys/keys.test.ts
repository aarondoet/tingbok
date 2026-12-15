import { describe, expect, it } from "vitest";
import { defaultKeyHasher } from "@better-auth/api-key";
import { Temporal } from "#lib/time/temporal.ts";
import {
	checkScopes,
	expiryOf,
	generateSecret,
	hashSecret,
	isExpired,
	KEY_PREFIX,
	startOf,
} from "./keys.ts";

const NOW = Temporal.Instant.from("2026-12-15T10:00:00Z");

describe("generateSecret", () => {
	it("starts with the prefix and carries 256 random bits, unpadded base64url", () => {
		const secret = generateSecret();
		expect(secret.startsWith(KEY_PREFIX)).toBe(true);
		expect(secret.slice(KEY_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]{43}$/);
	});

	it("never repeats", () => {
		const secrets = new Set(Array.from({ length: 200 }, generateSecret));
		expect(secrets.size).toBe(200);
	});
});

describe("startOf and hashSecret", () => {
	it("keeps the first characters, which the list shows", () => {
		expect(startOf("tbk_abcdefghijklmnop")).toBe("tbk_abcdefgh");
	});

	it("stores the API-key plugin's SHA-256 hash, never the secret", async () => {
		const secret = "tbk_example-secret";
		const hash = await hashSecret(secret);
		expect(hash).toBe(await defaultKeyHasher(secret));
		expect(hash).not.toContain(secret);
		expect(hash).toMatch(/^[A-Za-z0-9_-]{43}$/);
	});
});

describe("checkScopes", () => {
	const registered = new Set(["core:protocol.read", "core:protocol.edit"]);
	const isRegistered = (id: string) => registered.has(id);

	it("accepts registered permissions and returns them sorted", () => {
		expect(
			checkScopes(["core:protocol.edit", "core:protocol.read"], isRegistered),
		).toEqual({
			ok: true,
			scopes: ["core:protocol.edit", "core:protocol.read"],
		});
	});

	it("refuses an empty list, repeats, unknown permissions and permissions keys never hold", () => {
		expect(checkScopes([], isRegistered)).toEqual({
			ok: false,
			problem: "empty",
		});
		expect(
			checkScopes(["core:protocol.read", "core:protocol.read"], isRegistered),
		).toEqual({ ok: false, problem: "repeated" });
		expect(checkScopes(["core:nothing.here"], isRegistered)).toEqual({
			ok: false,
			problem: "unknown",
		});
		expect(checkScopes(["core:token.manage"], () => true)).toEqual({
			ok: false,
			problem: "not-for-keys",
		});
		expect(checkScopes(["core:token.create"], () => true)).toEqual({
			ok: false,
			problem: "not-for-keys",
		});
	});
});

describe("expiryOf", () => {
	const timeZone = "Europe/Berlin";

	it("is none for a key that does not expire", () => {
		expect(expiryOf({ choice: "none", now: NOW, timeZone })).toBeNull();
	});

	it("counts whole days from now for the presets", () => {
		expect(expiryOf({ choice: "30", now: NOW, timeZone })!.toString()).toBe(
			"2027-01-14T10:00:00Z",
		);
		expect(expiryOf({ choice: "365", now: NOW, timeZone })!.toString()).toBe(
			"2027-12-15T10:00:00Z",
		);
	});

	it("ends an until date at the end of that day in the instance zone", () => {
		const until = Temporal.PlainDate.from("2027-03-27");
		// Berlin's clocks go forward at 02:00 on 2027-03-28, after midnight: the key works through
		// all of 2027-03-27, which ends at local midnight, CET (23:00Z on the 27th).
		expect(
			expiryOf({ choice: "until", now: NOW, until, timeZone })!.toString(),
		).toBe("2027-03-27T23:00:00Z");
		// The clocks go back on 2027-10-31, so midnight on the 31st is still CEST (22:00Z on the 30th).
		const october = Temporal.PlainDate.from("2027-10-30");
		expect(
			expiryOf({
				choice: "until",
				now: NOW,
				until: october,
				timeZone,
			})!.toString(),
		).toBe("2027-10-30T22:00:00Z");
	});

	it("needs the until date for the until choice", () => {
		expect(() => expiryOf({ choice: "until", now: NOW, timeZone })).toThrow(
			RangeError,
		);
	});
});

describe("isExpired", () => {
	it("is false without an expiry and at any time before it", () => {
		expect(isExpired(null, NOW)).toBe(false);
		expect(isExpired(NOW.add({ seconds: 1 }), NOW)).toBe(false);
	});

	it("is true from the expiry instant on", () => {
		expect(isExpired(NOW, NOW)).toBe(true);
		expect(isExpired(NOW.subtract({ seconds: 1 }), NOW)).toBe(true);
	});
});
