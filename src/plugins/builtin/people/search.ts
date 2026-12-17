/*
 * What the people registry offers the search index: the kinds of people and groups, and the entries of
 * every person and group. An entry carries the display name, the handle and the kind of a person, never an
 * email address or a note; it is found by every signed-in user, and its link needs `builtin:people.manage`.
 * An archived person stays findable (the filter shows it); a forgotten one is removed from the index.
 */
import type { PersonSummary, GroupSummary } from "./types.ts";
import { m } from "./i18n.gen.js";

/** The search kinds this plugin registers. */
export const PERSON_KIND = "builtin:people/person";
export const GROUP_KIND = "builtin:people/group";

/** The source key of a person's entry: stable for the person, the root after merges. */
export const personSource = (personId: string) => `${PERSON_KIND}:${personId}`;
export const groupSource = (groupId: string) => `${GROUP_KIND}:${groupId}`;

/** The kinds, with their facets: the kind of a person and whether it is archived. */
export const SEARCH_KINDS = [
	{
		id: PERSON_KIND,
		label: m.search_kind_person,
		icon: "user",
		facets: [
			{
				key: "kind",
				label: m.field_kind,
				type: "enum" as const,
				options: [
					{ value: "member", label: m.kind_member },
					{ value: "guest", label: m.kind_guest },
					{ value: "contact", label: m.kind_contact },
				],
			},
			{ key: "archived", label: m.status_archived, type: "boolean" as const },
		],
	},
	{
		id: GROUP_KIND,
		label: m.search_kind_group,
		icon: "users",
		facets: [
			{ key: "archived", label: m.status_archived, type: "boolean" as const },
		],
	},
];

/** The entry of a person: name, handle and kind only. */
export function personEntry(person: PersonSummary) {
	return {
		sourceKey: personSource(person.personId),
		kind: PERSON_KIND,
		access: "public" as const,
		audience: { authenticated: true as const },
		title: person.displayName,
		body: [person.displayName, person.handle ?? ""].join(" "),
		url: `/x/builtin/people?q=${encodeURIComponent(person.handle ?? person.displayName)}`,
		linkPermission: "builtin:people.manage",
		facets: { kind: person.kind, archived: person.archived },
		badges: person.archived
			? [{ label: m.status_archived, icon: "archive" }]
			: [],
	};
}

/** The entry of a people group: name, handle and description. */
export function groupEntry(group: GroupSummary) {
	return {
		sourceKey: groupSource(group.groupId),
		kind: GROUP_KIND,
		access: "public" as const,
		audience: { authenticated: true as const },
		title: group.displayName,
		body: [group.displayName, group.handle, group.description ?? ""].join(" "),
		url: "/x/builtin/people/groups",
		linkPermission: "builtin:people.manage",
		facets: { archived: group.archived },
		badges: group.archived
			? [{ label: m.status_archived, icon: "archive" }]
			: [],
	};
}
