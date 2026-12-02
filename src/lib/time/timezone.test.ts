import { afterEach, describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import {
	getTimezone,
	isTimeZoneId,
	resolveInstanceZone,
	setTimezoneResolver,
} from "./timezone.ts";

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

describe("getTimezone", () => {
	afterEach(() => {
		setTimezoneResolver(undefined);
		vi.unstubAllEnvs();
	});

	it("returns TZ when it is set", async () => {
		vi.stubEnv("TZ", "Europe/Berlin");
		expect(await getTimezone()).toBe("Europe/Berlin");
	});

	it("returns the system zone when TZ is unset", async () => {
		vi.stubEnv("TZ", undefined);
		expect(await getTimezone({ user: { id: "u1" } })).toBe(
			Temporal.Now.timeZoneId(),
		);
	});

	it("prefers the resolver's zone and passes it the context", async () => {
		vi.stubEnv("TZ", "Europe/Berlin");
		const resolve = vi.fn(async () => "America/New_York");
		setTimezoneResolver({ resolve, onInvalid: vi.fn() });
		const ctx = { protocol: { id: "p1" }, meetingType: { id: "t1" } };
		expect(await getTimezone(ctx)).toBe("America/New_York");
		expect(resolve).toHaveBeenCalledWith(ctx);
	});

	it("falls back to the instance zone when the resolver has no opinion", async () => {
		vi.stubEnv("TZ", "Europe/Berlin");
		setTimezoneResolver({ resolve: () => undefined, onInvalid: vi.fn() });
		expect(await getTimezone()).toBe("Europe/Berlin");
	});

	it("ignores and reports an invalid zone from the resolver", async () => {
		vi.stubEnv("TZ", "Europe/Berlin");
		const onInvalid = vi.fn();
		setTimezoneResolver({ resolve: () => "+02:00", onInvalid });
		const ctx = { user: { id: "u1" } };
		expect(await getTimezone(ctx)).toBe("Europe/Berlin");
		expect(onInvalid).toHaveBeenCalledWith("+02:00", ctx);
	});
});
