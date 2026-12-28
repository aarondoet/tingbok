import { describe, expect, it } from "vitest";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { nextPurgeDay, purgeSlot } from "./service.ts";

describe("the daily purge's schedule", () => {
	it("runs a day's purge at 03:30 UTC", () => {
		expect(purgeSlot(Temporal.PlainDate.from("2026-03-29")).toString()).toBe(
			"2026-03-29T03:30:00Z",
		);
	});

	it("picks today's purge until its time has passed, then tomorrow's", () => {
		const day = (text: string) =>
			nextPurgeDay(Temporal.Instant.from(text)).toString();
		expect(day("2026-03-29T03:00:00Z")).toBe("2026-03-29");
		expect(day("2026-03-29T03:30:00Z")).toBe("2026-03-29");
		expect(day("2026-03-29T03:30:01Z")).toBe("2026-03-30");
		expect(day("2026-03-29T23:59:59Z")).toBe("2026-03-30");
	});
});
