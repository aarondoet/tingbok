/*
 * The `todo` and `todos` blocks of `builtin:todos`: the fields of a todo (a fence's front matter and a task
 * line's attributes are the same fields) and the filter of the query block. Pure.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";

/** The block types' names as a fence writes them. */
export const TODO_LANG = "todo";
export const TODOS_LANG = "todos";

/** A todo's identity as the compile assigns it: `T-<n>`. */
export const TODO_ID = /^T-\d+$/;

export const STATUSES = [
	"open",
	"in-progress",
	"waiting",
	"resolved",
	"cancelled",
] as const;

export type TodoStatus = (typeof STATUSES)[number];

/** The statuses of a todo that still asks for something. */
export const UNRESOLVED: readonly TodoStatus[] = [
	"open",
	"in-progress",
	"waiting",
];

/** A relative reminder: minutes, hours, days or weeks after the protocol first became a draft. */
export const RELATIVE_REMINDER = /^\+(\d{1,4})([mhdw])$/;

/** An absolute reminder: a date, or a date with a time of day. */
export const ABSOLUTE_REMINDER = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?$/;

/** A calendar date as it is written (`2026-12-24`); undefined for anything else. */
export function parseDate(text: unknown): Temporal.PlainDate | undefined {
	if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text)) {
		return undefined;
	}
	try {
		return Temporal.PlainDate.from(text);
	} catch {
		return undefined;
	}
}

/** The duration of a relative reminder's unit. */
const UNITS: Readonly<
	Record<string, (count: number) => Temporal.DurationLike>
> = {
	m: (minutes) => ({ minutes }),
	h: (hours) => ({ hours }),
	d: (days) => ({ days }),
	w: (weeks) => ({ weeks }),
};

/**
 * The absolute form of a relative reminder that counts from `from`: a date and time of day in `timeZone`.
 * Undefined for any other value.
 */
export function explicitReminder(
	value: unknown,
	from: Temporal.Instant,
	timeZone: string,
): string | undefined {
	const [, count, unit] =
		typeof value === "string" ? (RELATIVE_REMINDER.exec(value) ?? []) : [];
	const duration = unit === undefined ? undefined : UNITS[unit];
	if (duration === undefined) return undefined;
	return from
		.toZonedDateTimeISO(timeZone)
		.add(duration(Number(count)))
		.toPlainDateTime()
		.toString({ smallestUnit: "minute" })
		.replace("T", " ");
}

/** Whether a `remind` value is one of the two forms and, when absolute, a real date and time. */
export function isReminder(text: string): boolean {
	if (RELATIVE_REMINDER.test(text)) return true;
	if (!ABSOLUTE_REMINDER.test(text)) return false;
	try {
		Temporal.PlainDateTime.from(text.replace(" ", "T"));
		return true;
	} catch {
		return false;
	}
}

/** A date field: the `PlainDate` the shorthand resolver gives, or the text a document writes. */
const date = v.union([
	v.instance(Temporal.PlainDate),
	v.pipe(
		v.string(),
		v.check((text) => parseDate(text) !== undefined, "date"),
		v.transform((text) => Temporal.PlainDate.from(text)),
	),
]);

/** A list written as a YAML list or, as in a task line, as comma-separated text. */
export function listOf(value: unknown): string[] {
	const parts = Array.isArray(value)
		? value.map(String)
		: typeof value === "string"
			? value.split(",")
			: [];
	return [...new Set(parts.map((part) => part.trim()).filter(Boolean))];
}

const names = v.pipe(
	v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64))),
	v.check(
		(list) =>
			new Set(list.map((name) => name.replace(/^@/, "").toLowerCase())).size ===
			list.length,
		"duplicate",
	),
);

/** The fields of a todo. All are optional: a later occurrence inherits what it leaves out. */
export const todoBlock = v.object({
	id: v.optional(
		v.pipe(v.string(), v.regex(TODO_ID), v.metadata({ undocumented: true })),
	),
	status: v.optional(v.picklist(STATUSES)),
	start: v.optional(date),
	due: v.optional(date),
	/** Since when the todo has been waiting. */
	since: v.optional(date),
	assignees: v.optional(names),
	waiting: v.optional(v.pipe(v.string(), v.maxLength(500))),
	remind: v.optional(v.pipe(v.string(), v.check(isReminder, "remind"))),
	tags: v.optional(names),
	/** Reserved. */
	replaces: v.optional(v.pipe(v.string(), v.metadata({ undocumented: true }))),
});

export type TodoBlockData = v.InferOutput<typeof todoBlock>;

/** One value or a list of them, as a list. */
function oneOrMany<T extends v.GenericSchema<unknown, string>>(item: T) {
	return v.optional(
		v.union([
			v.array(item),
			v.pipe(
				item,
				v.transform((value) => [value]),
			),
		]),
	);
}

const word = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(64));

/** The filter of a `todos` query block. Every key is optional; an absent one does not filter. */
export const todosBlock = v.object({
	status: oneOrMany(v.picklist(STATUSES)),
	assignee: oneOrMany(word),
	tag: oneOrMany(word),
	/** Meeting type short names: the todos those types own. */
	type: oneOrMany(word),
});

export type TodosBlockData = v.InferOutput<typeof todosBlock>;
