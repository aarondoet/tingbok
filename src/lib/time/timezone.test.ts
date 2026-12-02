import { describe, expect, it, vi } from "vitest";
import { isTimeZoneId, resolveInstanceZone } from "./timezone.ts";

describe("isTimeZoneId", () => {
	it.each(["Europe/Berlin", "America/New_York", "UTC", "Etc/UTC"])(
		"accepts %s",
		(id) => {
			expect(isTimeZoneId(id)).toBe(true);
		},
	);

	it.each(["Mars/Olympus", "", "+01:00", "-05:00", "Europe/Berlin "])(
		"rejects %j",
		(id) => {
			expect(isTimeZoneId(id)).toBe(false);
		},
	);
});

describe("resolveInstanceZone", () => {
	const systemZone = () => "Asia/Tokyo";

	it("uses a valid TZ", () => {
		expect(resolveInstanceZone({ tz: "Europe/Berlin", systemZone })).toEqual({
			zone: "Europe/Berlin",
			source: "TZ",
		});
	});

	it("falls back to the system zone when TZ is unset or empty", () => {
		expect(resolveInstanceZone({ tz: undefined, systemZone })).toEqual({
			zone: "Asia/Tokyo",
			source: "system",
		});
		expect(resolveInstanceZone({ tz: " ", systemZone })).toEqual({
			zone: "Asia/Tokyo",
			source: "system",
		});
	});

	it("uses UTC when the system zone is unusable (Node reports Etc/Unknown for an empty TZ)", () => {
		expect(
			resolveInstanceZone({ tz: "", systemZone: () => "Etc/Unknown" }),
		).toEqual({
			zone: "UTC",
			source: "system",
		});
	});

	it("asks Temporal for the system zone by default", () => {
		expect(resolveInstanceZone({ tz: undefined }).zone).toBe(
			Temporal.Now.timeZoneId(),
		);
	});

	it("reads TZ from the process by default", () => {
		vi.stubEnv("TZ", "America/New_York");
		expect(resolveInstanceZone()).toEqual({
			zone: "America/New_York",
			source: "TZ",
		});
		vi.unstubAllEnvs();
	});

	it("fails readably for an invalid TZ", () => {
		expect(() =>
			resolveInstanceZone({ tz: "Mars/Olympus", systemZone }),
		).toThrow(
			'TZ must be an IANA time zone such as Europe/Berlin, got "Mars/Olympus"',
		);
	});
});
