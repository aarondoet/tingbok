/* What somebody decides before an import: where the protocols go, and who their people are here. Pure. */
import type { SourcePerson, SourceProtocol } from "./source.ts";

export interface TypeInfo {
	id: string;
	name: string;
	shortName: string;
}

/** The protocols of one meeting type in the files. Minutes from elsewhere have none: their `id` is empty. */
export interface TypeGroup {
	id: string;
	name?: string;
	count: number;
	/** The type here that looks like it; empty when none does. */
	match: string;
}

export function typeGroups(
	protocols: readonly SourceProtocol[],
	types: readonly TypeInfo[],
): TypeGroup[] {
	const groups = new Map<string, TypeGroup>();
	const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
	for (const { type } of protocols) {
		const id = type?.id ?? "";
		const group = groups.get(id);
		if (group !== undefined) {
			group.count += 1;
			continue;
		}
		const match =
			type &&
			(types.find((here) => here.id === type.id) ??
				types.find((here) => same(here.shortName, type.shortName)) ??
				types.find((here) => same(here.name, type.name)));
		groups.set(id, {
			id,
			...(type ? { name: type.name } : {}),
			count: 1,
			match: match?.id ?? "",
		});
	}
	return [...groups.values()];
}

/** Whether the files come from this very instance: they name a meeting type of it by its id. */
export const isFromHere = (
	protocols: readonly SourceProtocol[],
	types: readonly TypeInfo[],
): boolean =>
	protocols.some(({ type }) => types.some(({ id }) => id === type?.id));

/** Somebody the attendance lists name by number, with what the files say about them. */
export interface PlannedPerson extends SourcePerson {
	id: string;
	/** In how many protocols. */
	count: number;
}

/** The people of these protocols, those who are in the most first. */
export function peopleIn(
	protocols: readonly SourceProtocol[],
	known: ReadonlyMap<string, SourcePerson>,
): PlannedPerson[] {
	const people = new Map<string, PlannedPerson>();
	for (const protocol of protocols) {
		for (const { id, name } of protocol.people) {
			const before = people.get(id);
			people.set(id, {
				id,
				...(name === undefined ? {} : { name }),
				...before,
				...known.get(id),
				count: (before?.count ?? 0) + 1,
			});
		}
	}
	return [...people.values()].toSorted((a, b) => b.count - a.count);
}
