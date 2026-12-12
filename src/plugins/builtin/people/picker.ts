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
