import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { type FormatContext, functions } from "./functions.ts";

const en = { locale: "en", timeZone: "Europe/Berlin" };
const de = { locale: "de", timeZone: "Europe/Berlin" };
const format = (
	fn: string,
	value: unknown,
	options = {},
	ctx: FormatContext = en,
) => functions[fn]!.format(value, options, ctx);
const select = (
	fn: string,
	value: unknown,
	keys: string[],
	options = {},
	ctx = en,
) => functions[fn]!.select!(value, options, ctx, keys);

describe(":string", () => {
	it("formats and selects by exact match", () => {
		expect(format("string", 42)).toBe("42");
		expect(select("string", "b", ["a", "b"])).toEqual(["b"]);
		expect(select("string", "c", ["a", "b"])).toEqual([]);
	});
});

describe(":number, :integer, :percent", () => {
	it("format in the definition's locale with numeric options", () => {
		expect(format("number", 1234.5, {}, de)).toBe("1.234,5");
		expect(format("number", "2", { minimumFractionDigits: "2" })).toBe("2.00");
		expect(format("integer", 3.9)).toBe("3");
		expect(format("percent", 0.19, {}, de)).toBe("19\u00a0%");
	});

	it("rejects values that are not numbers", () => {
		expect(() => format("number", "abc")).toThrow(TypeError);
		expect(() => format("number", {})).toThrow(TypeError);
	});

	it("select an exact key before the plural category", () => {
		expect(select("integer", 1, ["one", "1", "other"])).toEqual(["1", "one"]);
		expect(select("number", 5, ["one", "few"])).toEqual([]);
		expect(select("number", 1, ["one", "0"], { select: "exact" })).toEqual([]);
		expect(select("number", 2, ["two", "one"], { select: "ordinal" })).toEqual([
			"two",
		]);
		expect(
			select("integer", 2, ["", "few"], {}, { ...en, locale: "pl" }),
		).toEqual(["few"]);
	});
});

describe(":currency, :unit", () => {
	it("format", () => {
		expect(format("currency", 12.5, { currency: "EUR" }, de)).toBe(
			"12,50\u00a0€",
		);
		expect(format("unit", 3, { unit: "kilometer", unitDisplay: "short" })).toBe(
			"3 km",
		);
	});
});

describe(":date, :time, :datetime", () => {
	const instant = Temporal.Instant.from("2026-10-25T00:30:00Z");

	it("format Temporal values", () => {
		expect(format("date", Temporal.PlainDate.from("2026-03-29"), {}, de)).toBe(
			"29.03.2026",
		);
		expect(
			format("date", Temporal.PlainDate.from("2026-03-29"), { style: "long" }),
		).toBe("March 29, 2026");
		expect(format("time", Temporal.PlainTime.from("18:30"), {}, de)).toBe(
			"18:30",
		);
		expect(
			format(
				"datetime",
				Temporal.PlainDateTime.from("2026-12-24T18:30"),
				{},
				de,
			),
		).toBe("24.12.2026, 18:30");
		expect(
			format("datetime", Temporal.PlainDateTime.from("2026-12-24T18:30"), {
				month: "long",
			}),
		).toBe("December");
	});

	it("format dates with field options instead of a style", () => {
		const date = Temporal.PlainDate.from("2026-03-29");
		expect(format("date", date, { month: "long", year: "numeric" }, de)).toBe(
			"März 2026",
		);
		expect(format("date", date, { weekday: "short" })).toBe("Sun");
		expect(
			format("date", date, {
				year: "numeric",
				month: "2-digit",
				day: "2-digit",
			}),
		).toBe("03/29/2026");
		expect(format("date", date, { day: "numeric", style: "long" })).toBe("29");
	});

	it("show instants in the context's zone (the repeated hour of 2026-10-25)", () => {
		expect(format("time", instant, {}, de)).toBe("02:30");
		expect(format("time", instant.add({ hours: 1 }), {}, de)).toBe("02:30");
		expect(() =>
			format("time", instant, {}, { locale: "de", timeZone: undefined }),
		).toThrow(/time zone/);
	});

	it("reject unsupported values", () => {
		expect(() => format("date", "2026-03-29")).toThrow(TypeError);
		expect(() => format("time", Temporal.PlainDate.from("2026-03-29"))).toThrow(
			TypeError,
		);
	});
});

describe(":list, :duration", () => {
	it("format", () => {
		expect(format("list", ["Anna", "Ben", "Cem"], {}, de)).toBe(
			"Anna, Ben und Cem",
		);
		expect(
			format("list", ["a", "b"], { type: "disjunction", style: "short" }),
		).toBe("a or b");
		expect(format("duration", Temporal.Duration.from("PT1H30M"), {}, de)).toBe(
			"1 Stunde, 30 Minuten",
		);
		expect(
			format("duration", Temporal.Duration.from("PT1H30M"), { style: "short" }),
		).toBe("1 hr, 30 min");
	});

	it("reject unsupported values", () => {
		expect(() => format("list", "a")).toThrow(TypeError);
		expect(() => format("duration", "PT1H")).toThrow(TypeError);
	});
});
