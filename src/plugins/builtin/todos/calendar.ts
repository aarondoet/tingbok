/*
 * The deadline events of todos, written through `builtin:calendar` only: an all-day event on the due date for
 * the accounts among the assignees. A todo that is done, gone, undated or assigned to no account has none.
 * Like reminders, the events are deliberately not filtered by access.
 */
import type { PluginExports } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { accountsOf, handleResolver, type People } from "./assignees.ts";
import { UNRESOLVED } from "./block.ts";
import type { Stored } from "./service.ts";

export type Calendar = PluginExports["builtin:calendar"];

/** The key of a todo's event. */
export const deadlineKey = (todoId: string) =>
	`builtin:todos/deadline:${todoId}`;

/** Writes or removes a todo's deadline event, whatever `stored` (undefined once deleted) asks for. */
export async function syncDeadline(
	deps: {
		calendar: Calendar;
		people: People | undefined;
		baseUrl: string;
	},
	todoId: string,
	stored: Stored | undefined,
): Promise<void> {
	const row = stored?.todo;
	const users =
		deps.people === undefined ||
		row === undefined ||
		row.due === null ||
		!(UNRESOLVED as readonly string[]).includes(row.status)
			? []
			: await accountsOf(
					deps.people,
					handleResolver(deps.people),
					row.assignees,
				);
	if (users.length === 0) {
		await deps.calendar.removeEvent(deadlineKey(todoId));
	} else {
		const text = row!.body.split("\n")[0]!;
		await deps.calendar.upsertEvent(
			{
				sourceKey: deadlineKey(todoId),
				title: text === "" ? todoId : `${todoId} ${text}`,
				start: Temporal.PlainDate.from(row!.due!),
				url: new URL(`/x/builtin/todos/${todoId}`, deps.baseUrl).href,
				status: "confirmed",
				audience: { users },
			},
			{ typeId: row!.typeId },
		);
	}
}
