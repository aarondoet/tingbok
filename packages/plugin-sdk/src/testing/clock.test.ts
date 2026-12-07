import { describe, expect, it } from "vitest";
import { FakeClock } from "./clock.ts";

describe("FakeClock", () => {
	it("starts at a fixed instant by default", () => {
		expect(new FakeClock().now().toString()).toBe("2026-01-05T09:00:00Z");
	});

	it("advances and jumps", () => {
		const clock = new FakeClock("2026-03-28T12:00:00Z");
		const { now } = clock;
		expect(clock.advance({ hours: 25 }).toString()).toBe(
			"2026-03-29T13:00:00Z",
		);
		expect(now().toString()).toBe("2026-03-29T13:00:00Z");
		clock.set(Temporal.Instant.from("2027-01-01T00:00:00Z"));
		expect(now().toString()).toBe("2027-01-01T00:00:00Z");
		clock.set("2027-06-01T00:00:00Z");
		expect(now().toString()).toBe("2027-06-01T00:00:00Z");
		expect(
			new FakeClock(Temporal.Instant.from("2026-01-01T00:00:00Z"))
				.advance("PT1M")
				.toString(),
		).toBe("2026-01-01T00:01:00Z");
	});

	it("refuses to run backwards", () => {
		expect(() => new FakeClock().advance({ minutes: -1 })).toThrow(RangeError);
	});

	it("shows the wall-clock time across a DST change", () => {
		const clock = new FakeClock("2026-03-29T00:30:00Z");
		expect(clock.zoned("Europe/Berlin").hour).toBe(1);
		clock.advance({ hours: 1 });
		expect(clock.zoned("Europe/Berlin").hour).toBe(3);
	});
});
