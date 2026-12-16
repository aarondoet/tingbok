/* What the components show for the values of a todo. */
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { TodoStatus } from "./block.ts";
import { m } from "./i18n.gen.js";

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
