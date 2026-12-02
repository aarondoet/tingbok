/**
 * The MessageFormat 2 function registry. Each function declares the TypeScript type of its input
 * (used for the generated signatures), formats a value, and, if it can, selects variant keys.
 * Formatting always uses the locale of the resolved definition. `Intl` objects are cached per
 * locale and options; they are immutable, so the cache holds no per-request state.
 */
import { Temporal } from "#lib/time/temporal.ts";

export type FormatContext = {
	/** The locale of the resolved definition. */
	locale: string;
	/** The zone instants are shown in; required only when an instant is formatted. */
	timeZone: string | undefined;
};

export type FunctionOptions = Readonly<Record<string, unknown>>;

export type MessageFunction = {
	/** The TypeScript type of the input, as written into generated signatures. */
	input: string;
	format: (
		value: unknown,
		options: FunctionOptions,
		ctx: FormatContext,
	) => string;
	/** The given keys that match the value, best first. Functions without it cannot select. */
	select?: (
		value: unknown,
		options: FunctionOptions,
		ctx: FormatContext,
		keys: readonly string[],
	) => string[];
};

/** Options that MessageFormat 2 writes as strings but `Intl` expects as numbers. */
const NUMERIC_OPTIONS = new Set([
	"minimumIntegerDigits",
	"minimumFractionDigits",
	"maximumFractionDigits",
	"minimumSignificantDigits",
	"maximumSignificantDigits",
	"roundingIncrement",
]);

/** MessageFormat 2 options that `Intl` does not know. */
const MF2_ONLY_OPTIONS = new Set(["select", "style"]);

function intlOptions(
	options: FunctionOptions,
	keep: readonly string[] = [],
): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	for (const [name, value] of Object.entries(options)) {
		if (MF2_ONLY_OPTIONS.has(name) && !keep.includes(name)) continue;
		result[name] =
			NUMERIC_OPTIONS.has(name) && typeof value === "string"
				? Number(value)
				: value;
	}
	return result;
}

const cache = new Map<string, unknown>();

function cached<T>(
	kind: string,
	locale: string,
	options: Record<string, unknown>,
	create: () => T,
): T {
	const id = `${kind}\u0000${locale}\u0000${JSON.stringify(options)}`;
	let value = cache.get(id) as T | undefined;
	if (value === undefined) {
		value = create();
		cache.set(id, value);
	}
	return value;
}

function numberFormat(locale: string, options: Record<string, unknown>) {
	return cached(
		"NumberFormat",
		locale,
		options,
		() => new Intl.NumberFormat(locale, options as Intl.NumberFormatOptions),
	);
}

function toNumber(value: unknown): number {
	const number = typeof value === "string" ? Number(value) : value;
	if (typeof number !== "number" || Number.isNaN(number)) {
		throw new TypeError(`Expected a number, got ${String(value)}`);
	}
	return number;
}

function numeric(extra: Record<string, unknown>): MessageFunction {
	return {
		input: "number",
		format: (value, options, { locale }) =>
			numberFormat(locale, { ...intlOptions(options), ...extra }).format(
				toNumber(value),
			),
		select: (value, options, { locale }, keys) => {
			const number = toNumber(value);
			const exact = keys.filter((key) => key !== "" && Number(key) === number);
			if (options.select === "exact") return exact;
			const pluralOptions = {
				...intlOptions(options),
				type: options.select === "ordinal" ? "ordinal" : "cardinal",
			};
			const rules = cached(
				"PluralRules",
				locale,
				pluralOptions,
				() =>
					new Intl.PluralRules(
						locale,
						pluralOptions as Intl.PluralRulesOptions,
					),
			);
			const category = rules.select(number);
			return keys.includes(category) ? [...exact, category] : exact;
		},
	};
}

type Formattable =
	| Temporal.PlainDate
	| Temporal.PlainTime
	| Temporal.PlainDateTime
	| Temporal.ZonedDateTime;

/** A Temporal value ready for `toLocaleString`: instants are placed in the time zone. */
function temporal(
	value: unknown,
	types: readonly (abstract new (...args: never[]) => unknown)[],
	{ timeZone }: FormatContext,
): Formattable {
	if (!types.some((type) => value instanceof type)) {
		throw new TypeError(`Unsupported value ${String(value)}`);
	}
	if (value instanceof Temporal.Instant) {
		if (!timeZone)
			throw new TypeError("Formatting an instant needs a time zone");
		return value.toZonedDateTimeISO(timeZone);
	}
	return value as Formattable;
}

/** The field options of `:date`; given any of them, they replace `style`. */
const DATE_FIELDS = ["weekday", "year", "month", "day"] as const;

function dateOptions(options: FunctionOptions): Intl.DateTimeFormatOptions {
	const fields = Object.fromEntries(
		DATE_FIELDS.filter((name) => options[name] !== undefined).map((name) => [
			name,
			options[name],
		]),
	);
	return Object.keys(fields).length > 0
		? fields
		: {
				dateStyle: (options.style ??
					"medium") as Intl.DateTimeFormatOptions["dateStyle"],
			};
}

const DATE_TYPES = [
	Temporal.PlainDate,
	Temporal.PlainDateTime,
	Temporal.ZonedDateTime,
	Temporal.Instant,
];
const TIME_TYPES = [
	Temporal.PlainTime,
	Temporal.PlainDateTime,
	Temporal.ZonedDateTime,
	Temporal.Instant,
];
const DATE_TIME_TYPES = [
	Temporal.PlainDateTime,
	Temporal.ZonedDateTime,
	Temporal.Instant,
];

export const functions: Readonly<Record<string, MessageFunction>> = {
	string: {
		input: "string",
		format: (value) => String(value),
		select: (value, _options, _ctx, keys) =>
			keys.filter((key) => key === String(value)),
	},
	number: numeric({}),
	integer: numeric({ maximumFractionDigits: 0, roundingMode: "trunc" }),
	percent: numeric({ style: "percent" }),
	currency: {
		input: "number",
		format: (value, options, { locale }) =>
			numberFormat(locale, {
				...intlOptions(options),
				style: "currency",
			}).format(toNumber(value)),
	},
	unit: {
		input: "number",
		format: (value, options, { locale }) =>
			numberFormat(locale, { ...intlOptions(options), style: "unit" }).format(
				toNumber(value),
			),
	},
	date: {
		input:
			"Temporal.PlainDate | Temporal.PlainDateTime | Temporal.ZonedDateTime | Temporal.Instant",
		format: (value, options, ctx) =>
			temporal(value, DATE_TYPES, ctx).toLocaleString(
				ctx.locale,
				dateOptions(options),
			),
	},
	time: {
		input:
			"Temporal.PlainTime | Temporal.PlainDateTime | Temporal.ZonedDateTime | Temporal.Instant",
		format: (value, options, ctx) =>
			temporal(value, TIME_TYPES, ctx).toLocaleString(ctx.locale, {
				timeStyle: (options.style ??
					"short") as Intl.DateTimeFormatOptions["timeStyle"],
			}),
	},
	datetime: {
		input: "Temporal.PlainDateTime | Temporal.ZonedDateTime | Temporal.Instant",
		format: (value, options, ctx) => {
			const own = intlOptions(options);
			return temporal(value, DATE_TIME_TYPES, ctx).toLocaleString(
				ctx.locale,
				(Object.keys(own).length > 0
					? own
					: {
							dateStyle: "medium",
							timeStyle: "short",
						}) as Intl.DateTimeFormatOptions,
			);
		},
	},
	list: {
		input: "readonly string[]",
		format: (value, options, { locale }) => {
			if (!Array.isArray(value)) throw new TypeError("Expected a list");
			const listOptions = {
				type: options.type ?? "conjunction",
				style: options.style ?? "long",
			};
			return cached(
				"ListFormat",
				locale,
				listOptions,
				() =>
					new Intl.ListFormat(locale, listOptions as Intl.ListFormatOptions),
			).format(value.map(String));
		},
	},
	duration: {
		input: "Temporal.Duration",
		format: (value, options, { locale }) => {
			if (!(value instanceof Temporal.Duration)) {
				throw new TypeError("Expected a Temporal.Duration");
			}
			return value.toLocaleString(locale, {
				style: options.style ?? "long",
			} as Intl.DateTimeFormatOptions);
		},
	},
};
