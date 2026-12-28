/**
 * Repeating dates: the recurrence rules the app understands (a subset of RFC 5545), their dates, and the fields of the
 * `RecurrenceBuilder` of `@tingbok/plugin-sdk/ui`. Everything works on wall-clock values, without a time zone.
 *
 * ```ts
 * import { firstOccurrences, parseRecurrence } from "@tingbok/plugin-sdk/recurrence";
 * const weekly = parseRecurrence({ rrule: "FREQ=WEEKLY;BYDAY=MO", dtstart: "2027-01-04T18:30" });
 * firstOccurrences(weekly, 3); // the first three Mondays at 18:30
 * ```
 */
export {
	formFromRecurrence,
	moveRecurrenceForm,
	newRecurrenceForm,
	type RecurrenceForm,
	recurrenceFromForm,
} from "./form.ts";
export {
	type ByDay,
	encodeRecurrence,
	firstOccurrences,
	formatRule,
	type Frequency,
	nextOccurrences,
	occurrencesBetween,
	parseRecurrence,
	parseRule,
	type Recurrence,
	RecurrenceError,
	type RecurrenceErrorCode,
	type RuleParts,
	type StoredRecurrence,
	type Weekday,
} from "./rule.ts";
