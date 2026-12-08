import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { vDuration, vInstant, vPlainDate, vPlainDateTime } from "./valibot.ts";

describe("vPlainDate", () => {
	it("parses an ISO date string and passes an instance through", () => {
		const date = v.parse(vPlainDate(), "2026-03-29");
		expect(date).toBeInstanceOf(Temporal.PlainDate);
		expect(date.toString()).toBe("2026-03-29");
		const instance = Temporal.PlainDate.from("2026-10-25");
		expect(v.parse(vPlainDate(), instance)).toBe(instance);
	});

	it.each(["2026-02-30", "2026-12-24T10:00", "24.12.2026", "", 20261224])(
		"rejects %j",
		(input) => {
			expect(v.safeParse(vPlainDate(), input).success).toBe(false);
		},
	);
});

describe("vPlainDateTime", () => {
	it.each([
		["2026-03-29T02:30", "2026-03-29T02:30:00"],
		["2026-10-25T02:30:15", "2026-10-25T02:30:15"],
		["2026-10-25T02:30:15.123456", "2026-10-25T02:30:15.123456"],
		["2026-03-29 02:30", "2026-03-29T02:30:00"],
	])(
		"parses %s (wall-clock, even when the time does not exist or repeats in a zone)",
		(input, expected) => {
			expect(v.parse(vPlainDateTime(), input).toString()).toBe(expected);
		},
	);

	it.each(["2026-03-29", "2026-03-29T25:00", "2026-03-29T02:30Z"])(
		"rejects %j",
		(input) => {
			expect(v.safeParse(vPlainDateTime(), input).success).toBe(false);
		},
	);

	it("passes an instance through", () => {
		const value = Temporal.PlainDateTime.from("2026-12-24T18:30");
		expect(v.parse(vPlainDateTime(), value)).toBe(value);
	});
});

describe("vInstant", () => {
	it("parses strings with Z or an offset", () => {
		expect(v.parse(vInstant(), "2026-03-29T01:00:00Z").toString()).toBe(
			"2026-03-29T01:00:00Z",
		);
		expect(v.parse(vInstant(), "2026-10-25T02:30:00+01:00").toString()).toBe(
			"2026-10-25T01:30:00Z",
		);
	});

	it.each(["2026-03-29T01:00:00", "2026-03-29", "now"])(
		"rejects %j",
		(input) => {
			expect(v.safeParse(vInstant(), input).success).toBe(false);
		},
	);

	it("rejects other Temporal types", () => {
		expect(
			v.safeParse(vInstant(), Temporal.PlainDate.from("2026-03-29")).success,
		).toBe(false);
	});
});

describe("vDuration", () => {
	it("parses ISO 8601 durations and passes an instance through", () => {
		expect(v.parse(vDuration(), "PT1H30M").total("minutes")).toBe(90);
		const value = Temporal.Duration.from({ days: 7 });
		expect(v.parse(vDuration(), value)).toBe(value);
	});

	it.each(["90 minutes", "1:30", ""])("rejects %j", (input) => {
		expect(v.safeParse(vDuration(), input).success).toBe(false);
	});
});
