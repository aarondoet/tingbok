/* How an event repeats, as a text: for the pages, the mails and the export of a person's data. */
import {
	type ByDay,
	parseRule,
	type RuleParts,
	type Weekday,
} from "@tingbok/plugin-sdk/recurrence";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { m } from "./i18n.gen.js";

type Options = { locale?: string };

/** Some day that is a given weekday, for its name. */
const WEEKDAYS: Record<Weekday, Temporal.PlainDate> = {
	MO: Temporal.PlainDate.from("2027-01-04"),
	TU: Temporal.PlainDate.from("2027-01-05"),
	WE: Temporal.PlainDate.from("2027-01-06"),
	TH: Temporal.PlainDate.from("2027-01-07"),
	FR: Temporal.PlainDate.from("2027-01-08"),
	SA: Temporal.PlainDate.from("2027-01-09"),
	SU: Temporal.PlainDate.from("2027-01-10"),
};
const CODES = Object.keys(WEEKDAYS) as Weekday[];

const NTH: Record<string, typeof m.repeat_first> = {
	"1": m.repeat_first,
	"2": m.repeat_second,
	"3": m.repeat_third,
	"4": m.repeat_fourth,
	"5": m.repeat_fifth,
	"-1": m.repeat_last,
};

const weekdaysText = (days: readonly Weekday[], options: Options) =>
	days.map((day) => m.repeat_weekday({ day: WEEKDAYS[day] }, options));

function monthlyText(
	{ interval: n, byDay, bySetPos }: RuleParts,
	start: Temporal.PlainDate,
	options: Options,
): string {
	if (byDay.length === 0) {
		return m.repeat_monthly_day({ n, day: start.day }, options);
	}
	const text = ({ weekday, ordinal }: ByDay) =>
		NTH[String(ordinal)]?.({ day: WEEKDAYS[weekday] }, options);
	const days = byDay.map(text).filter((item) => item !== undefined);
	return bySetPos.length > 0 || days.length < byDay.length
		? m.repeat_other({}, options)
		: m.repeat_monthly_weekdays({ n, days }, options);
}

function patternText(
	parts: RuleParts,
	start: Temporal.PlainDate,
	options: Options,
): string {
	const { freq, interval: n, byDay, bySetPos } = parts;
	if (freq === "MONTHLY") return monthlyText(parts, start, options);
	if (freq === "YEARLY") return m.repeat_yearly({ n, day: start }, options);
	if (freq === "DAILY" && byDay.length === 0) {
		return m.repeat_daily({ n }, options);
	}
	// Every day on some weekdays is every week on them; every few days on them has no simple text.
	if (bySetPos.length > 0 || (freq === "DAILY" && n > 1)) {
		return m.repeat_other({}, options);
	}
	const days =
		byDay.length === 0
			? [CODES[start.dayOfWeek - 1]!]
			: byDay.map(({ weekday }) => weekday);
	return m.repeat_weekly({ n, days: weekdaysText(days, options) }, options);
}

/** The text of a rule for a series that starts on the given day, such as "Every week on Monday, until 1 March 2027". */
export function repeatText(
	rule: string,
	start: Temporal.PlainDate,
	options: Options = {},
): string {
	const parts = parseRule(rule);
	const text = patternText(parts, start, options);
	if (parts.until !== null) {
		return m.repeat_until({ text, until: parts.until }, options);
	}
	return parts.count === null
		? text
		: m.repeat_times({ text, count: parts.count }, options);
}
