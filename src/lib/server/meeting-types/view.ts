/*
 * What the meeting type pages show: a stored type as the forms' starting values. The forms send
 * the values back in the shape the schemas read (`SaveMeetingTypeSettings`).
 */
import type { FieldDef } from "#lib/syntax/frontmatter.ts";
import {
	formFromRecurrence,
	newRecurrenceForm,
	type RecurrenceForm,
} from "#lib/time/recurrence-form.ts";
import { RecurrenceError } from "#lib/time/recurrence.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Indexing } from "#lib/meeting-types/values.ts";
import type { meetingType } from "../db/schema/index.ts";

type Row = typeof meetingType.$inferSelect;

/** The starting values of the settings form, read from a stored type. */
export type SettingsValues = {
	name: string;
	shortName: string;
	anonymousRead: boolean;
	indexing: Indexing;
	/** `HH:MM`, or empty for none. */
	defaultStartTime: string;
	defaultDuration: string;
	agendaStart: { title: string; content: string }[];
	agendaEnd: { title: string; content: string }[];
	fields: FieldValues[];
	/** The selected PDF template, or empty for the default. */
	templateId: string;
};

/** A declared field as the fields editor shows it (its options are editable rows too). */
export type FieldValues = {
	key: string;
	kind: string;
	required: boolean;
	label: Record<string, string>;
	options: { value: string; label: Record<string, string> }[];
};

/** The recurrence builder's starting state. */
export type RecurrenceValues = {
	/** Whether the type repeats at all. */
	enabled: boolean;
	form: RecurrenceForm;
	/** Stored parts the builder cannot show (saving the builder's form replaces them). */
	notEditable: boolean;
};

const HHMM = (time: Temporal.PlainTime) =>
	time.toString({ smallestUnit: "minute" });

/** The agenda rows of a stored list (an item without content has an empty content field). */
function rowsOf(
	items: Row["agendaStart"],
): { title: string; content: string }[] {
	return items.map((item) => ({
		title: item.title,
		content: item.content ?? "",
	}));
}

/** A stored field as the fields editor's starting row. */
function fieldOf(field: FieldDef): FieldValues {
	return {
		key: field.key,
		kind: field.kind,
		required: field.required,
		label: { ...field.label },
		options: (field.options ?? []).map((option) => ({
			value: option.value,
			label: { ...option.label },
		})),
	};
}

/** The settings form's starting values for a stored type. */
export function settingsOf(row: Row): SettingsValues {
	return {
		name: row.name,
		shortName: row.shortName,
		anonymousRead: row.anonymousRead,
		indexing: row.indexing,
		defaultStartTime: timeOf(row.defaultStartTime),
		defaultDuration: row.defaultDuration
			? String(Math.round(row.defaultDuration.total({ unit: "minutes" })))
			: "",
		agendaStart: rowsOf(row.agendaStart),
		agendaEnd: rowsOf(row.agendaEnd),
		fields: row.fields.map(fieldOf),
		templateId: row.templateId ?? "",
	};
}

/**
 * The recurrence builder's starting state. A stored rule the builder cannot show is kept as the
 * builder's form of a new rule, flagged as not editable.
 */
export function recurrenceOf(
	row: Row,
	today: Temporal.PlainDate,
): RecurrenceValues {
	const fallback = newRecurrenceForm({ date: today, time: "19:00" });
	if (!row.recurrence)
		return { enabled: false, form: fallback, notEditable: false };
	try {
		return {
			enabled: true,
			form: formFromRecurrence(row.recurrence),
			notEditable: false,
		};
	} catch (error) {
		if (!(error instanceof RecurrenceError)) throw error;
		return { enabled: true, form: fallback, notEditable: true };
	}
}

/** The time as the form shows it (`HH:MM`), for a stored default; empty for none. */
export function timeOf(time: Temporal.PlainTime | null | undefined): string {
	return time ? HHMM(time) : "";
}

/**
 * What an unset `indexing` of a meeting type resolves to on this instance (§10.9): the instance
 * default. `SEO_NOINDEX` is not read yet, so the default is "index"; the page says so.
 */
export const INSTANCE_INDEXING = "index" as const;
