/*
 * The `todos` block in a PDF: the todos it lists at the time of the export, as a list. The host sanitises the
 * HTML again; every value is escaped here all the same.
 */
import { m } from "./i18n.gen.js";
import { day, statusLabel } from "./labels.ts";
import type { TodoDto } from "./server.ts";

const escape = (text: string): string =>
	text.replace(/[&<>"']/g, (found) => `&#${found.charCodeAt(0)};`);

function item(todo: TodoDto): string {
	const details = [
		statusLabel(todo.status),
		...(todo.draft ? [m.draft()] : []),
		...(todo.due ? [m.due({ date: day(todo.due) })] : []),
		...(todo.assignees.length > 0
			? [
					m.assigned_to({
						names: todo.assignees.map((found) => found.name).join(", "),
					}),
				]
			: []),
	];
	return `<li><strong>${escape(todo.id)}</strong> ${escape(todo.body.split("\n")[0]!)} (${escape(details.join(" · "))})</li>`;
}

export const todosHtml = (todos: readonly TodoDto[]): string =>
	todos.length === 0
		? `<p>${escape(m.block_empty())}</p>`
		: `<ul>${todos.map(item).join("")}</ul>`;
