/*
 * Who a todo's handles name, through `builtin:people`: a handle names a person or a people group, and a group
 * is expanded when it is used, never snapshotted. The plugin keeps no assignees of its own.
 */
import type { PluginExports } from "@tingbok/plugin-sdk";

export type People = PluginExports["builtin:people"];

/** A handle as a list shows it. */
export interface Assignee {
	handle: string;
	name: string;
	kind: "person" | "people-group" | "unknown";
	archived: boolean;
}

/** A resolver that asks for each handle once. */
export function handleResolver(people: People) {
	const found = new Map<string, ReturnType<People["resolveHandle"]>>();
	return (handle: string) => {
		const key = handle.toLowerCase();
		let entry = found.get(key);
		if (entry === undefined) {
			entry = people.resolveHandle(key);
			found.set(key, entry);
		}
		return entry;
	};
}

export type HandleResolver = ReturnType<typeof handleResolver>;

/** The handles of a todo with their names; an unknown handle keeps its text. */
export async function assigneesOf(
	resolve: HandleResolver,
	handles: readonly string[],
): Promise<Assignee[]> {
	return Promise.all(
		handles.map(async (handle) => {
			const found = await resolve(handle);
			return found === undefined
				? { handle, name: handle, kind: "unknown" as const, archived: false }
				: {
						handle,
						name: found.displayName,
						kind: found.type,
						archived: found.archived,
					};
		}),
	);
}

/**
 * The active persons the handles stand for, each once. With `reminded`, a person or a group that switched
 * reminders off reaches nobody; a person it names can still be reached through another assignment.
 */
export async function personsOf(
	people: People,
	resolve: HandleResolver,
	handles: readonly string[],
	options: { reminded: boolean },
): Promise<string[]> {
	const persons = new Set<string>();
	for (const handle of handles) {
		const found = await resolve(handle);
		if (found === undefined || found.archived) continue;
		if (options.reminded && !found.reminders) continue;
		const refs =
			found.type === "person"
				? [{ personId: found.personId }]
				: await people.membersOf(found.groupId);
		for (const ref of refs) {
			const person = await people.getPerson(ref);
			if (person === undefined || person.archived) continue;
			if (options.reminded && !person.reminders) continue;
			persons.add(person.personId);
		}
	}
	return [...persons];
}

/** The accounts among the persons the handles stand for. */
export async function accountsOf(
	people: People,
	resolve: HandleResolver,
	handles: readonly string[],
): Promise<string[]> {
	const users = new Set<string>();
	for (const personId of await personsOf(people, resolve, handles, {
		reminded: false,
	})) {
		const userId = await people.userIdOf(personId);
		if (userId !== undefined) users.add(userId);
	}
	return [...users];
}

/** How a todo is a user's own: assigned to them, or to a group they are in. */
export interface Mine {
	direct: boolean;
	/** The names of the groups that reach them. */
	groups: string[];
}

/**
 * How the handles reach one user: by their person or the groups it is a member of. Without a person, only the
 * user's own username counts.
 */
export function mineResolver(
	people: People,
	resolve: HandleResolver,
	user: { id: string; username?: string },
): (handles: readonly string[]) => Promise<Mine | undefined> {
	const self = people.personOfUser(user.id);
	const members = new Map<string, Promise<boolean>>();
	const inGroup = (groupId: string, personId: string) => {
		let entry = members.get(groupId);
		if (entry === undefined) {
			entry = people
				.membersOf(groupId)
				.then((refs) => refs.some((ref) => ref.personId === personId));
			members.set(groupId, entry);
		}
		return entry;
	};
	return async (handles) => {
		const person = await self;
		const mine: Mine = { direct: false, groups: [] };
		for (const handle of handles) {
			if (person === undefined) {
				mine.direct ||= user.username?.toLowerCase() === handle.toLowerCase();
				continue;
			}
			const found = await resolve(handle);
			if (found === undefined) continue;
			if (found.type === "person") {
				mine.direct ||= found.personId === person.personId;
			} else if (await inGroup(found.groupId, person.personId)) {
				mine.groups.push(found.displayName);
			}
		}
		return mine.direct || mine.groups.length > 0 ? mine : undefined;
	};
}
