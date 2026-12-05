import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import type { Database } from "../db/client.ts";
import {
	checkRule,
	consumeRateLimit,
	MAX_WINDOW_SECONDS,
	windowStartOf,
} from "./limiter.ts";

const rule = { key: "test:key", limit: 3, windowSeconds: 60 };

describe("checkRule", () => {
	it("accepts a rule at the bounds", () => {
		expect(() =>
			checkRule({ key: "k", limit: 1, windowSeconds: 1 }),
		).not.toThrow();
		expect(() =>
			checkRule({
				key: "k".repeat(200),
				limit: 2_147_483_647,
				windowSeconds: MAX_WINDOW_SECONDS,
			}),
		).not.toThrow();
	});

	it.each([
		["an empty key", { key: "", limit: 1, windowSeconds: 1 }],
		[
			"a key over 200 characters",
			{ key: "k".repeat(201), limit: 1, windowSeconds: 1 },
		],
		["a limit of zero", { key: "k", limit: 0, windowSeconds: 1 }],
		["a fractional limit", { key: "k", limit: 1.5, windowSeconds: 1 }],
		[
			"a limit beyond the column",
			{ key: "k", limit: 2_147_483_648, windowSeconds: 1 },
		],
		["a window of zero", { key: "k", limit: 1, windowSeconds: 0 }],
		["a fractional window", { key: "k", limit: 1, windowSeconds: 0.5 }],
		[
			"a window over a day",
			{ key: "k", limit: 1, windowSeconds: MAX_WINDOW_SECONDS + 1 },
		],
	])("rejects %s", (_name, bad) => {
		expect(() => checkRule(bad)).toThrow(RangeError);
	});
});

describe("windowStartOf", () => {
	it("aligns the window to whole multiples of its length since the epoch", () => {
		const now = Temporal.Instant.from("2026-01-05T09:00:30.250Z");
		expect(windowStartOf(now, 60).toString()).toBe("2026-01-05T09:00:00Z");
		expect(windowStartOf(now, 3600).toString()).toBe("2026-01-05T09:00:00Z");
		// Windows of 7 seconds start at multiples of 7 since the epoch, not at the minute.
		const seven = windowStartOf(now, 7);
		expect((seven.epochMilliseconds / 1000) % 7).toBe(0);
		expect(Temporal.Instant.compare(seven, now)).toBeLessThanOrEqual(0);
		expect(
			Temporal.Instant.compare(now, seven.add({ seconds: 7 })),
		).toBeLessThan(0);
		expect(
			windowStartOf(
				Temporal.Instant.from("1969-12-31T23:59:59Z"),
				60,
			).toString(),
		).toBe("1969-12-31T23:59:00Z");
	});
});

describe("consumeRateLimit", () => {
	it("fails when the database returns no row for the count", async () => {
		const database = {
			insert: () => ({
				values: () => ({
					onConflictDoUpdate: () => ({ returning: async () => [] }),
				}),
			}),
		} as unknown as Database;
		const clock = new FakeClock();
		await expect(
			consumeRateLimit(rule, { database, clock: clock.now }),
		).rejects.toThrow("was not written");
	});

	it("rejects an invalid rule before it touches the database", async () => {
		const database = {} as Database;
		await expect(
			consumeRateLimit(
				{ ...rule, limit: 0 },
				{ database, clock: new FakeClock().now },
			),
		).rejects.toBeInstanceOf(RangeError);
	});
});
