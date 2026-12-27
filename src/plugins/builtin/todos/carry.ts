/*
 * The carry-over: the open todos of a meeting type from its earlier protocols, as task lines with their IDs and
 * no text (the text and the rest are inherited).
 */
import type { TodoStatus } from "./block.ts";
import type { VisibleTodo } from "./query.ts";

export const CHARS: Record<TodoStatus, string> = {
	open: " ",
	"in-progress": "/",
	waiting: "?",
	resolved: "x",
	cancelled: "-",
};

/**
 * The todos a protocol can take over: owned by its type, in a carried status, seen in an earlier protocol and
 * not already in this one.
 */
export function carryCandidates(
	todos: readonly VisibleTodo[],
	protocol: { id: string; typeId: string; startsAt: string },
	statuses: readonly TodoStatus[],
): VisibleTodo[] {
	return todos.filter(
		({ stored, view }) =>
			stored.todo.typeId === protocol.typeId &&
			statuses.includes(view.state.status) &&
			stored.appearances.every(
				(entry) =>
					entry.protocolId !== protocol.id || entry.kind !== "occurrence",
			) &&
			view.occurrences.some((entry) => entry.startsAt < protocol.startsAt),
	);
}

/**
 * The task lines of the candidates. An internal todo stays internal: in a public agenda item its line is
 * marked so.
 */
export function carryLines(
	todos: readonly VisibleTodo[],
	item: { internal: boolean },
): string {
	return todos
		.map(({ stored, view }) => {
			const flag =
				stored.todo.access === "internal" && !item.internal ? " internal" : "";
			return `- [${CHARS[view.state.status]}] {#${stored.todo.id}${flag}}`;
		})
		.join("\n");
}
