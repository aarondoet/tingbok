/* What the components show for the values of a todo. */
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { TodoStatus } from "./block.ts";
import { m } from "./i18n.gen.js";
import type { ChangeDto } from "./server.ts";

const STATUS_LABELS = {
	open: () => m.status_open(),
	"in-progress": () => m.status_in_progress(),
	waiting: () => m.status_waiting(),
	resolved: () => m.status_resolved(),
	cancelled: () => m.status_cancelled(),
} satisfies Record<TodoStatus, () => string>;

export const statusLabel = (status: TodoStatus): string =>
	STATUS_LABELS[status]();

export const STATUS_COLOURS = {
	open: "primary",
	"in-progress": "warning",
	waiting: "neutral",
	resolved: "success",
	cancelled: "neutral",
} as const satisfies Record<TodoStatus, string>;

/** A date of a DTO, as a message formats it. */
export const day = (text: string): Temporal.PlainDate =>
	Temporal.PlainDate.from(text);

export const todoHref = (id: string): string => `/x/builtin/todos/${id}`;

/** The date and time of day of a DTO, as a message formats it. */
export const moment = (text: string): Temporal.PlainDateTime =>
	Temporal.PlainDateTime.from(text);

/** What a refused action says to the user: the reason it was given, else `fallback`. */
export function refusalText(thrown: unknown, fallback: string): string {
	const { body } = thrown as { body?: { code?: unknown; message?: unknown } };
	return body?.code === "action-refused" ? String(body.message) : fallback;
}

/** A change made outside of the protocols, one line for each field it set. */
export function changeLines(change: ChangeDto): string[] {
	const line = <T>(
		value: T | null | undefined,
		field: () => string,
		text: (value: T) => string,
	): string[] => {
		if (value === undefined) return [];
		return [
			value === null ? m.change_cleared({ field: field() }) : text(value),
		];
	};
	/** An empty list is a field that was emptied. */
	const listed = <T>(list: T[] | undefined) =>
		list?.length === 0 ? null : list;
	return [
		...line(change.status, m.filter_status, (status) =>
			m.change_status({ status: statusLabel(status) }),
		),
		...line(listed(change.assignees), m.field_assignees, (assignees) =>
			m.assigned_to({ names: assignees.map(({ name }) => name).join(", ") }),
		),
		...line(change.start, m.field_start, (text) =>
			m.start({ date: day(text) }),
		),
		...line(change.due, m.field_due, (text) => m.due({ date: day(text) })),
		...line(change.since, m.field_since, (text) =>
			m.since({ date: day(text) }),
		),
		...line(change.waiting, m.field_waiting, (reason) => m.waiting({ reason })),
		...line(listed(change.tags), m.field_tags, (tags) =>
			m.change_tags({ tags: tags.join(", ") }),
		),
	];
}
