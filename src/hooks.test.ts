import type { Transporter } from "@sveltejs/kit/hooks";
import { parse, stringify } from "devalue";
import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { transport } from "./hooks.ts";

/** What SvelteKit does with the transport hook: devalue with the encoders and decoders. */
const transporters: [string, Transporter][] = Object.entries(transport);
const reducers = Object.fromEntries(
	transporters.map(([name, t]) => [name, t.encode]),
);
const revivers = Object.fromEntries(
	transporters.map(([name, t]) => [name, t.decode]),
);
const roundTrip = <T>(value: T): T =>
	parse(stringify(value, reducers), revivers) as T;

describe("transport", () => {
	// DST edges in Europe/Berlin: 2026-03-29 02:00 does not exist, 2026-10-25 02:30 occurs twice.
	const values = {
		instant: Temporal.Instant.from("2026-03-29T00:59:59.999999Z"),
		zonedBefore: Temporal.ZonedDateTime.from(
			"2026-10-25T02:30:00+02:00[Europe/Berlin]",
		),
		zonedAfter: Temporal.ZonedDateTime.from(
			"2026-10-25T02:30:00+01:00[Europe/Berlin]",
		),
		plainDate: Temporal.PlainDate.from("2026-03-29"),
		plainTime: Temporal.PlainTime.from("02:30:00.000001"),
		plainDateTime: Temporal.PlainDateTime.from("2026-03-29T02:30"),
		duration: Temporal.Duration.from("P1DT2H30M"),
	};

	it("round-trips every Temporal type, each as its own type", () => {
		const result = roundTrip(values);
		for (const [key, value] of Object.entries(values)) {
			const revived = result[key as keyof typeof values];
			expect(revived.constructor).toBe(value.constructor);
			expect(revived.toString()).toBe(value.toString());
		}
	});

	it("keeps the two occurrences of a repeated wall-clock time apart", () => {
		const { zonedBefore, zonedAfter } = roundTrip(values);
		expect(zonedBefore.offset).toBe("+02:00");
		expect(zonedAfter.offset).toBe("+01:00");
		expect(zonedBefore.equals(zonedAfter)).toBe(false);
	});

	it("leaves other values to devalue", () => {
		const other = { text: "2026-03-29", n: 1, nested: [values.plainDate] };
		expect(roundTrip(other)).toEqual({
			...other,
			nested: [expect.any(Temporal.PlainDate)],
		});
	});
});
