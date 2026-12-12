import { describe, expect, it, vi } from "vitest";
import * as recurrenceForm from "#lib/time/recurrence-form.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { meetingType } from "../db/schema/index.ts";
import { INSTANCE_INDEXING, recurrenceOf, settingsOf, timeOf } from "./view.ts";

// Only the rethrow of an error that is not a recurrence error needs a failing helper.
vi.mock("#lib/time/recurrence-form.ts", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("#lib/time/recurrence-form.ts")>();
	return { ...actual, formFromRecurrence: vi.fn(actual.formFromRecurrence) };
});

type Row = typeof meetingType.$inferSelect;

const today = Temporal.PlainDate.from("2026-12-10");

/** A stored type with no settings, overridden per test. */
function rowOf(overrides: Partial<Row> = {}): Row {
	return {
		id: "5c7e4d2a-0000-4000-8000-000000000001",
		name: "Council",
		shortName: "Co",
		anonymousRead: false,
		indexing: "inherit",
		recurrence: null,
		defaultStartTime: null,
		defaultDuration: null,
		agendaStart: [],
		agendaEnd: [],
		fields: [],
		rules: [],
		pluginConfig: {},
		...overrides,
	} as Row;
}

describe("the settings form's starting values", () => {
	it("shows the empty defaults of a type without settings", () => {
		expect(settingsOf(rowOf())).toEqual({
			name: "Council",
			shortName: "Co",
			anonymousRead: false,
			indexing: "inherit",
			defaultStartTime: "",
			defaultDuration: "",
			agendaStart: [],
			agendaEnd: [],
			fields: [],
			templateId: "",
		});
	});

	it("shows the start as HH:MM, the length in whole minutes and the agenda rows", () => {
		const values = settingsOf(
			rowOf({
				anonymousRead: true,
				indexing: "noindex",
				defaultStartTime: Temporal.PlainTime.from("19:30"),
				defaultDuration: Temporal.Duration.from({ minutes: 90 }),
				agendaStart: [
					{ title: "Welcome" },
					{ title: "Minutes", content: "Read" },
				],
			}),
		);
		expect(values).toMatchObject({
			anonymousRead: true,
			indexing: "noindex",
			defaultStartTime: "19:30",
			defaultDuration: "90",
			agendaStart: [
				{ title: "Welcome", content: "" },
				{ title: "Minutes", content: "Read" },
			],
		});
	});

	it("copies each declared field, its labels and its options; a field without options has none", () => {
		const values = settingsOf(
			rowOf({
				fields: [
					{
						key: "room",
						label: { en: "Room" },
						kind: "enum",
						required: true,
						options: [{ value: "hall", label: { en: "Hall" } }],
					},
					{
						key: "note",
						label: { en: "Note" },
						kind: "longtext",
						required: false,
					},
				],
			}),
		);
		expect(values.fields).toEqual([
			{
				key: "room",
				kind: "enum",
				required: true,
				label: { en: "Room" },
				options: [{ value: "hall", label: { en: "Hall" } }],
			},
			{
				key: "note",
				kind: "longtext",
				required: false,
				label: { en: "Note" },
				options: [],
			},
		]);
	});

	it("rounds a length to the nearest whole minute", () => {
		const values = settingsOf(
			rowOf({ defaultDuration: Temporal.Duration.from({ seconds: 5400 }) }),
		);
		expect(values.defaultDuration).toBe("90");
	});
});

describe("the recurrence builder's starting state", () => {
	it("starts a type without a rule as a new weekly rule on today's weekday, switched off", () => {
		const state = recurrenceOf(rowOf(), today);
		expect(state.enabled).toBe(false);
		expect(state.notEditable).toBe(false);
		expect(state.form).toMatchObject({
			freq: "WEEKLY",
			date: "2026-12-10",
			time: "19:00",
			weekdays: ["TH"],
		});
	});

	it("shows a rule the builder can take as it is stored", () => {
		const stored = recurrenceForm.recurrenceFromForm(
			recurrenceForm.newRecurrenceForm({ date: today, time: "18:15" }),
		);
		const state = recurrenceOf(rowOf({ recurrence: stored }), today);
		expect(state).toMatchObject({ enabled: true, notEditable: false });
		expect(state.form).toMatchObject({ freq: "WEEKLY", time: "18:15" });
	});

	it("flags a stored rule the builder cannot show, and starts from a new rule instead", () => {
		const state = recurrenceOf(
			rowOf({
				recurrence: {
					rrule: "FREQ=WEEKLY;BYDAY=MO;BYSETPOS=1",
					dtstart: "2026-12-07T19:00:00",
				},
			}),
			today,
		);
		expect(state).toMatchObject({ enabled: true, notEditable: true });
		expect(state.form).toMatchObject({ date: "2026-12-10", time: "19:00" });
	});

	it("passes on an error that is not a recurrence error", () => {
		vi.mocked(recurrenceForm.formFromRecurrence).mockImplementationOnce(() => {
			throw new TypeError("unexpected");
		});
		const stored = recurrenceForm.recurrenceFromForm(
			recurrenceForm.newRecurrenceForm({ date: today, time: "18:15" }),
		);
		expect(() => recurrenceOf(rowOf({ recurrence: stored }), today)).toThrow(
			TypeError,
		);
	});
});

describe("times and the instance default", () => {
	it("shows no time as an empty field and a time as HH:MM", () => {
		expect(timeOf(null)).toBe("");
		expect(timeOf(undefined)).toBe("");
		expect(timeOf(Temporal.PlainTime.from("07:05"))).toBe("07:05");
	});

	it("resolves an inherited search-engine setting to the instance default, for now", () => {
		expect(INSTANCE_INDEXING).toBe("index");
	});
});
