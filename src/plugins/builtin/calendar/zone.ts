/*
 * The `VTIMEZONE` of a calendar text: a series names its zone, so that its dates keep their time of day when the clocks
 * change, and the format wants the rules of a zone beside its name. The changes of the clocks are written out one by one
 * for the years a reader needs, because the time zone data has no rules, only changes.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";

/** The years after the last start of a series for which its zone is described. */
const YEARS = 20;

const pad = (value: number) => String(value).padStart(2, "0");

/** `+0100`, or with seconds as some offsets of old have them. */
function offsetText(nanoseconds: number): string {
	const seconds = Math.abs(nanoseconds) / 1e9;
	const rest = seconds % 60;
	return `${nanoseconds < 0 ? "-" : "+"}${pad(Math.floor(seconds / 3600))}${pad(Math.floor(seconds / 60) % 60)}${rest === 0 ? "" : pad(rest)}`;
}

/** `20270328T020000` */
export const compactTime = (value: Temporal.PlainDateTime): string =>
	value.toString({ smallestUnit: "second" }).replaceAll(/[-:]/g, "");

/** The description of a zone for events that start between two instants. */
export function timezoneText(
	zone: string,
	first: Temporal.Instant,
	last: Temporal.Instant,
): string {
	const start = first.toZonedDateTimeISO(zone);
	const end = last.toZonedDateTimeISO(zone).add({ years: YEARS });
	// The changes with the same two offsets are one part of the description, with one date each.
	const parts = new Map<
		string,
		{ from: number; to: number; dates: Temporal.PlainDateTime[] }
	>();
	const add = (from: number, to: number, date: Temporal.PlainDateTime) => {
		const key = `${from}:${to}`;
		const part = parts.get(key) ?? { from, to, dates: [] };
		part.dates.push(date);
		parts.set(key, part);
	};
	// The change before the first event says what the clocks show then.
	let change =
		start.add({ nanoseconds: 1 }).getTimeZoneTransition("previous") ??
		undefined;
	if (change === undefined) {
		const { offsetNanoseconds } = start;
		add(
			offsetNanoseconds,
			offsetNanoseconds,
			new Temporal.PlainDateTime(1970, 1, 1),
		);
		change = start.getTimeZoneTransition("next") ?? undefined;
	}
	while (
		change !== undefined &&
		Temporal.ZonedDateTime.compare(change, end) <= 0
	) {
		const from = change.subtract({ nanoseconds: 1 }).offsetNanoseconds;
		add(
			from,
			change.offsetNanoseconds,
			// By the clock before the change.
			change.withTimeZone("UTC").add({ nanoseconds: from }).toPlainDateTime(),
		);
		change = change.getTimeZoneTransition("next") ?? undefined;
	}
	const lines = [...parts.values()].flatMap(({ from, to, dates }) => {
		const kind = to > from ? "DAYLIGHT" : "STANDARD";
		const [begins, ...others] = dates.map(compactTime);
		return [
			`BEGIN:${kind}`,
			`DTSTART:${begins!}`,
			`TZOFFSETFROM:${offsetText(from)}`,
			`TZOFFSETTO:${offsetText(to)}`,
			...others.map((date) => `RDATE:${date}`),
			`END:${kind}`,
		];
	});
	return ["BEGIN:VTIMEZONE", `TZID:${zone}`, ...lines, "END:VTIMEZONE"].join(
		"\r\n",
	);
}
