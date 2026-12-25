/*
 * Reading todos for one reader: each todo as the policy lets them see it, filtered on what they see, so a
 * filter never reveals what a list hides.
 */
import type { ServerContext } from "@tingbok/plugin-sdk";
import { handleResolver, type People } from "./assignees.ts";
import type { AppearanceEntry, OccurrenceRow, Stored } from "./service.ts";
import { type Rights, type TodoView, viewOf } from "./view.ts";

export type Actor = {
	kind: "user" | "token" | "system" | "anonymous";
	id?: string;
};

/** The checks a list of todos needs: who may read a protocol, and its internal parts. */
export type ReadAccess = Pick<
	ServerContext["access"],
	"canRead" | "canReadInternal"
>;

/** What the actor may read of each protocol, asked once per protocol. */
export async function rightsFor(
	access: ReadAccess,
	actor: Actor,
	protocolIds: Iterable<string>,
): Promise<(protocolId: string) => Rights> {
	const rights = new Map<string, Rights>();
	for (const protocolId of new Set(protocolIds)) {
		const read = await access.canRead(actor, protocolId);
		rights.set(protocolId, {
			read,
			internal: read && (await access.canReadInternal(actor, protocolId)),
		});
	}
	return (protocolId) =>
		rights.get(protocolId) ?? { read: false, internal: false };
}

export interface VisibleTodo {
	stored: Stored;
	view: TodoView<OccurrenceRow, AppearanceEntry>;
}

/** The todos the actor may see, each with what they see of it. */
export async function visibleTodos(
	access: ReadAccess,
	actor: Actor,
	stored: Iterable<Stored>,
): Promise<VisibleTodo[]> {
	const all = [...stored];
	const rights = await rightsFor(
		access,
		actor,
		all.flatMap((entry) => entry.appearances.map((a) => a.protocolId)),
	);
	return all.flatMap((entry) => {
		const view = viewOf(entry.occurrences, entry.appearances, rights);
		return view === undefined ? [] : [{ stored: entry, view }];
	});
}

/** A filter of a list; an absent key does not filter. */
export interface TodoFilter {
	status?: readonly string[];
	/** Handles; a group's handle also matches its members' todos, not the other way round. */
	assignee?: readonly string[];
	tag?: readonly string[];
	dueFrom?: string;
	dueTo?: string;
	/** Ids of owning meeting types. */
	typeIds?: readonly string[];
}

const name = (handle: string) => handle.replace(/^[@#]/, "").toLowerCase();

/** The handles an assignee filter matches. */
async function matchedHandles(
	people: People,
	handles: readonly string[],
): Promise<Set<string>> {
	const resolve = handleResolver(people);
	const matched = new Set<string>();
	for (const handle of handles.map(name)) {
		matched.add(handle);
		const found = await resolve(handle);
		if (found?.type !== "people-group") continue;
		for (const ref of await people.membersOf(found.groupId)) {
			const person = await people.getPerson(ref);
			if (person?.handle !== undefined) matched.add(name(person.handle));
		}
	}
	return matched;
}

/** The visible todos that match a filter. Without the people plugin the assignee filter is ignored. */
export async function filterTodos(
	todos: readonly VisibleTodo[],
	filter: TodoFilter,
	people: People | undefined,
): Promise<VisibleTodo[]> {
	const assignees =
		filter.assignee?.length && people !== undefined
			? await matchedHandles(people, filter.assignee)
			: undefined;
	const tags = filter.tag?.length ? new Set(filter.tag.map(name)) : undefined;
	return todos.filter(({ stored, view }) => {
		const { state } = view;
		return (
			(!filter.status?.length || filter.status.includes(state.status)) &&
			(assignees === undefined ||
				state.assignees.some((handle) => assignees.has(name(handle)))) &&
			(tags === undefined || state.tags.some((tag) => tags.has(name(tag)))) &&
			(filter.dueFrom === undefined ||
				(state.due !== undefined && state.due >= filter.dueFrom)) &&
			(filter.dueTo === undefined ||
				(state.due !== undefined && state.due <= filter.dueTo)) &&
			(!filter.typeIds?.length || filter.typeIds.includes(stored.todo.typeId))
		);
	});
}

/** The order of lists: undated last, then by due date, then by number. */
export function byDue(a: VisibleTodo, b: VisibleTodo): number {
	const due = (entry: VisibleTodo) => entry.view.state.due ?? "9999";
	const number = (entry: VisibleTodo) => Number(entry.stored.todo.id.slice(2));
	return due(a).localeCompare(due(b)) || number(a) - number(b);
}
