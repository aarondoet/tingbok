import { describe, expect, it } from "vitest";
import {
	formFromRecurrence,
	newRecurrenceForm,
	recurrenceFromForm,
	type RecurrenceForm,
} from "#lib/time/recurrence-form.ts";
import { RecurrenceError } from "#lib/time/recurrence.ts";
import { Temporal } from "#lib/time/temporal.ts";

function codeOf(run: () => unknown): string | undefined {
	try {
		run();
		return undefined;
	} catch (error) {
		expect(error).toBeInstanceOf(RecurrenceError);
		return (error as RecurrenceError).code;
	}
}

/** A complete form, to change one field at a time. */
const weekly: RecurrenceForm = {
	freq: "WEEKLY",
	interval: "1",
	weekdays: ["MO"],
	ordinal: "1",
	weekday: "TU",
	date: "2026-12-07",
	time: "18:30",
	end: "never",
	until: "",
	count: "",
};

describe("newRecurrenceForm", () => {
	it("starts on the weekday of the start date, at the given time", () => {
		// 2027-01-06 is a Wednesday.
		const form = newRecurrenceForm({
			date: Temporal.PlainDate.from("2027-01-06"),
			time: "07:15",
		});
		expect(form).toEqual({
			freq: "WEEKLY",
			interval: "1",
			weekdays: ["WE"],
			ordinal: "1",
			weekday: "WE",
			date: "2027-01-06",
			time: "07:15",
			end: "never",
			until: "",
			count: "",
		});
	});
});

describe("recurrenceFromForm", () => {
	it("writes the weekly pattern", () => {
		expect(recurrenceFromForm({ ...weekly, weekdays: ["MO"] })).toEqual({
			rrule: "FREQ=WEEKLY;BYDAY=MO",
			dtstart: "2026-12-07T18:30:00",
		});
	});

	it("writes several weekdays in week order", () => {
		expect(
			recurrenceFromForm({ ...weekly, weekdays: ["FR", "MO"] }).rrule,
		).toBe("FREQ=WEEKLY;BYDAY=MO,FR");
	});

	it("writes every other week", () => {
		expect(
			recurrenceFromForm({ ...weekly, interval: "2", weekdays: ["FR"] }).rrule,
		).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=FR");
	});

	it("writes the monthly ordinal pattern, including last", () => {
		expect(
			recurrenceFromForm({
				...weekly,
				freq: "MONTHLY",
				ordinal: "2",
				weekday: "TU",
			}).rrule,
		).toBe("FREQ=MONTHLY;BYDAY=2TU");
		expect(
			recurrenceFromForm({
				...weekly,
				freq: "MONTHLY",
				ordinal: "-1",
				weekday: "FR",
			}).rrule,
		).toBe("FREQ=MONTHLY;BYDAY=-1FR");
	});

	it("writes an end date as UNTIL and a number as COUNT", () => {
		expect(
			recurrenceFromForm({ ...weekly, end: "until", until: "2027-06-30" })
				.rrule,
		).toBe("FREQ=WEEKLY;BYDAY=MO;UNTIL=20270630");
		expect(
			recurrenceFromForm({ ...weekly, end: "count", count: "10" }).rrule,
		).toBe("FREQ=WEEKLY;BYDAY=MO;COUNT=10");
	});

	it("ignores the end fields that the chosen end does not use", () => {
		expect(
			recurrenceFromForm({
				...weekly,
				end: "never",
				until: "2027-06-30",
				count: "3",
			}).rrule,
		).toBe("FREQ=WEEKLY;BYDAY=MO");
	});

	it("refuses a weekly pattern without a weekday", () => {
		expect(codeOf(() => recurrenceFromForm({ ...weekly, weekdays: [] }))).toBe(
			"no-weekday",
		);
	});

	it.each([
		[{ interval: "" }, "invalid-interval"],
		[{ interval: "0" }, "invalid-interval"],
		[{ interval: "1.5" }, "invalid-interval"],
		[{ date: "" }, "invalid-dtstart"],
		[{ time: "" }, "invalid-dtstart"],
		[{ end: "until" as const, until: "" }, "invalid-until"],
		[{ end: "until" as const, until: "2027-02-30" }, "invalid-until"],
		[{ end: "count" as const, count: "" }, "invalid-count"],
		[{ end: "count" as const, count: "0" }, "invalid-count"],
		[{ end: "count" as const, count: "x" }, "invalid-count"],
		[{ freq: "MONTHLY" as const, ordinal: "0" }, "invalid-ordinal"],
		[{ freq: "MONTHLY" as const, ordinal: "6" }, "invalid-ordinal"],
		[{ freq: "MONTHLY" as const, ordinal: "" }, "invalid-ordinal"],
	])("refuses %j", (change, code) => {
		expect(codeOf(() => recurrenceFromForm({ ...weekly, ...change }))).toBe(
			code,
		);
	});
});

describe("formFromRecurrence", () => {
	it("reads a weekly rule back into the form", () => {
		expect(
			formFromRecurrence({
				rrule: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR",
				dtstart: "2026-12-07T18:30:00",
			}),
		).toEqual({
			freq: "WEEKLY",
			interval: "2",
			weekdays: ["MO", "FR"],
			ordinal: "1",
			weekday: "MO",
			date: "2026-12-07",
			time: "18:30",
			end: "never",
			until: "",
			count: "",
		});
	});

	it("reads a monthly ordinal rule with COUNT", () => {
		const form = formFromRecurrence({
			rrule: "FREQ=MONTHLY;BYDAY=-1FR;COUNT=4",
			dtstart: "2027-01-29T17:00:00",
		});
		expect(form).toMatchObject({
			freq: "MONTHLY",
			ordinal: "-1",
			weekday: "FR",
			end: "count",
			count: "4",
		});
	});

	it("reads a monthly rule with UNTIL", () => {
		expect(
			formFromRecurrence({
				rrule: "FREQ=MONTHLY;BYDAY=2TU;UNTIL=20271231",
				dtstart: "2027-01-12T19:00:00",
			}),
		).toMatchObject({ end: "until", until: "2027-12-31" });
	});

	it("round-trips what the builder writes", () => {
		const form: RecurrenceForm = {
			...weekly,
			interval: "2",
			weekdays: ["TU", "TH"],
			end: "until",
			until: "2027-03-31",
		};
		const stored = recurrenceFromForm(form);
		expect(recurrenceFromForm(formFromRecurrence(stored))).toEqual(stored);
	});

	it("refuses a rule the builder cannot show", () => {
		// Exclusions and BYSETPOS are kept by the stored form but have no field in the builder.
		expect(
			codeOf(() =>
				formFromRecurrence({
					rrule: "FREQ=WEEKLY;BYDAY=MO",
					dtstart: "2026-12-07T18:30:00",
					exdates: ["2026-12-14T18:30:00"],
				}),
			),
		).toBe("not-editable");
		expect(
			codeOf(() =>
				formFromRecurrence({
					rrule: "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1",
					dtstart: "2027-01-01T09:00:00",
				}),
			),
		).toBe("not-editable");
		// A monthly rule needs exactly one ordinal weekday, and a plain monthly rule has none.
		expect(
			codeOf(() =>
				formFromRecurrence({
					rrule: "FREQ=MONTHLY;BYDAY=2TU,3TU",
					dtstart: "2027-01-12T19:00:00",
				}),
			),
		).toBe("not-editable");
		expect(
			codeOf(() =>
				formFromRecurrence({
					rrule: "FREQ=MONTHLY",
					dtstart: "2027-01-31T09:00:00",
				}),
			),
		).toBe("not-editable");
	});

	it("refuses an invalid stored rule", () => {
		expect(
			codeOf(() =>
				formFromRecurrence({
					rrule: "FREQ=DAILY",
					dtstart: "2026-12-07T18:30:00",
				}),
			),
		).toBe("invalid-freq");
	});
});
