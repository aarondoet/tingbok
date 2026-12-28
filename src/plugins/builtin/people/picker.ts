import type { ComboboxOption } from "@tingbok/plugin-sdk/ui";
import type { GroupSummary, PersonSummary } from "./types.ts";

/** The options of a picker search: people first, then groups; values are `person:<id>` and `group:<id>`. */
export function pickerOptions(found: {
	people: readonly Pick<PersonSummary, "personId" | "displayName" | "handle">[];
	groups: readonly Pick<GroupSummary, "groupId" | "displayName" | "handle">[];
}): ComboboxOption[] {
	return [
		...found.people.map((person) => ({
			value: `person:${person.personId}`,
			label: person.handle
				? `${person.displayName} (@${person.handle})`
				: person.displayName,
		})),
		...found.groups.map((group) => ({
			value: `group:${group.groupId}`,
			label: `${group.displayName} (@${group.handle})`,
		})),
	];
}

/** The options of the same search with the handles as their values; whoever has none is left out. */
export function handleOptions(found: {
	people: readonly Pick<PersonSummary, "displayName" | "handle">[];
	groups: readonly Pick<GroupSummary, "displayName" | "handle">[];
}): ComboboxOption[] {
	return [...found.people, ...found.groups].flatMap(
		({ displayName, handle }) =>
			handle ? [{ value: handle, label: `${displayName} (@${handle})` }] : [],
	);
}
