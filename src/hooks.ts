import type { Transport } from "@sveltejs/kit/hooks";
import { Temporal } from "#lib/time/temporal.ts";

/**
 * Carries Temporal values through load data and remote functions (arguments and results) as their
 * ISO strings. Each type is revived as itself, so wall-clock values stay wall-clock.
 */
export const transport = {
	Instant: {
		encode: (value: unknown) =>
			value instanceof Temporal.Instant && value.toString(),
		decode: (value: string) => Temporal.Instant.from(value),
	},
	ZonedDateTime: {
		encode: (value: unknown) =>
			value instanceof Temporal.ZonedDateTime && value.toString(),
		decode: (value: string) => Temporal.ZonedDateTime.from(value),
	},
	PlainDate: {
		encode: (value: unknown) =>
			value instanceof Temporal.PlainDate && value.toString(),
		decode: (value: string) => Temporal.PlainDate.from(value),
	},
	PlainTime: {
		encode: (value: unknown) =>
			value instanceof Temporal.PlainTime && value.toString(),
		decode: (value: string) => Temporal.PlainTime.from(value),
	},
	PlainDateTime: {
		encode: (value: unknown) =>
			value instanceof Temporal.PlainDateTime && value.toString(),
		decode: (value: string) => Temporal.PlainDateTime.from(value),
	},
	Duration: {
		encode: (value: unknown) =>
			value instanceof Temporal.Duration && value.toString(),
		decode: (value: string) => Temporal.Duration.from(value),
	},
} satisfies Transport;
