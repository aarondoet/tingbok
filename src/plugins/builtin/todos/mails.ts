/*
 * The text of a reminder mail: a plain-text Liquid layout filled with localized messages. People with an
 * account get a link to each todo; a guest or contact gets the text alone.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";
import { Liquid } from "liquidjs";
import { m } from "./i18n.gen.js";
import type { TodoStatus } from "./block.ts";

const engine = new Liquid({ jsTruthy: true, renderLimit: 5_000 });

const LAYOUT = `{{ intro }}
{% for item in items %}
{{ item.id }} {{ item.text }}
{% for line in item.lines %}  {{ line }}
{% endfor %}{% endfor %}
{{ why }}
`;

/** One todo as a mail lists it. */
export interface MailedTodo {
	id: string;
	/** The first line of its body. */
	text: string;
	status: TodoStatus;
	due: string | null;
	/** The names it is assigned to. */
	assignees: readonly string[];
	/** The title and date of the protocol that raised it, as far as known. */
	protocol: { title: string; date: string };
	/** Whether that protocol is still a draft. */
	draft: boolean;
	/** The todo's page, for a recipient with an account. */
	url?: string;
}

export interface Mail {
	subject: string;
	text: string;
}

export const STATUS_NAMES: Record<TodoStatus, typeof m.status_open> = {
	open: m.status_open,
	"in-progress": m.status_in_progress,
	waiting: m.status_waiting,
	resolved: m.status_resolved,
	cancelled: m.status_cancelled,
};

/** A reminder about one or more todos, in the recipient's language. */
export async function reminderMail(
	todos: readonly MailedTodo[],
	options: { locale: string; kind: "digest" | "one-off" },
): Promise<Mail> {
	const at = { locale: options.locale };
	// Days as written: the date of a protocol may carry a time of day.
	const day = (value: string) => Temporal.PlainDate.from(value.slice(0, 10));
	const items = todos.map((todo) => ({
		id: todo.id,
		text: todo.text,
		lines: [
			m.mail_protocol(
				{ title: todo.protocol.title, date: day(todo.protocol.date) },
				at,
			),
			todo.due === null
				? m.mail_no_due({}, at)
				: m.mail_due({ date: day(todo.due) }, at),
			m.mail_status({ status: STATUS_NAMES[todo.status]({}, at) }, at),
			m.mail_assignees({ names: todo.assignees.join(", ") }, at),
			...(todo.draft ? [m.mail_draft({}, at)] : []),
			...(todo.url === undefined ? [] : [todo.url]),
		],
	}));
	const subject =
		options.kind === "one-off"
			? m.mail_subject_one_off({ id: todos[0]!.id }, at)
			: m.mail_subject({ count: todos.length }, at);
	const text = (await engine.parseAndRender(LAYOUT, {
		intro:
			options.kind === "one-off"
				? m.mail_intro_one_off({}, at)
				: m.mail_intro({}, at),
		items,
		why: m.mail_why({}, at),
	})) as string;
	return { subject, text };
}
