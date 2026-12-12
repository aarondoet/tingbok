import type { HookSpec, I18nKey } from "@tingbok/plugin-sdk";

/** A person as other plugins and the pickers see them: no email, no note. */
export interface PersonSummary {
	/** `P-<n>`, always the root after merges. */
	personId: string;
	handle?: string;
	displayName: string;
	kind: "member" | "guest" | "contact";
	archived: boolean;
	forgotten: boolean;
}

export interface GroupSummary {
	groupId: string;
	handle: string;
	displayName: string;
	description?: string;
	archived: boolean;
}

/** A reference to a person; always the root after merges. */
export interface PersonRef {
	personId: string;
}

export interface GroupRef {
	groupId: string;
}

export interface Recipient {
	personId: string;
	userId?: string;
	email: string;
	locale: string;
}

export interface PeopleExports {
	getPerson(ref: PersonRef): Promise<PersonSummary | undefined>;
	resolveHandle(
		handle: string,
	): Promise<
		| ({ type: "person" } & PersonSummary)
		| ({ type: "people-group" } & GroupSummary)
		| undefined
	>;
	createGuest(input: {
		displayName: string;
		note?: string;
	}): Promise<PersonRef>;
	listPeople(options?: {
		query?: string;
		kinds?: readonly PersonSummary["kind"][];
		includeArchived?: boolean;
		groupId?: string;
	}): Promise<PersonSummary[]>;
	membersOf(groupId: string, options?: { role?: string }): Promise<PersonRef[]>;
	expand(handles: readonly string[]): Promise<PersonRef[]>;
	recipientsOf(
		refs: readonly PersonRef[],
	): Promise<{ recipients: Recipient[]; omitted: PersonRef[] }>;
	userIdOf(personId: string): Promise<string | undefined>;
	personOfUser(userId: string): Promise<PersonRef | undefined>;
}

/** What a `person.before-archive` handler returns to deny the archiving. */
export interface ArchiveDenial {
	reason: I18nKey;
}

/** What a `person.resolve-extra` handler returns: a badge for the person card. */
export interface PersonBadge {
	label: I18nKey;
	text?: string;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:people": PeopleExports;
	}
	interface PluginHookPoints {
		"builtin:people/person.created": HookSpec<
			{ personId: string; kind: string; userId?: string },
			"after"
		>;
		"builtin:people/person.updated": HookSpec<
			{ personId: string; changed: string[] },
			"after"
		>;
		"builtin:people/person.archived": HookSpec<{ personId: string }, "after">;
		"builtin:people/person.restored": HookSpec<{ personId: string }, "after">;
		"builtin:people/person.merged": HookSpec<
			{ fromPersonId: string; intoPersonId: string },
			"after"
		>;
		"builtin:people/person.forgotten": HookSpec<{ personId: string }, "after">;
		"builtin:people/people-group.created": HookSpec<
			{ groupId: string },
			"after"
		>;
		"builtin:people/people-group.changed": HookSpec<
			{ groupId: string },
			"after"
		>;
		"builtin:people/people-group.archived": HookSpec<
			{ groupId: string },
			"after"
		>;
		"builtin:people/membership.added": HookSpec<
			{ groupId: string; personId: string; role?: string },
			"after"
		>;
		"builtin:people/membership.removed": HookSpec<
			{ groupId: string; personId: string; role?: string },
			"after"
		>;
		"builtin:people/person.before-archive": HookSpec<
			{ personId: string },
			"collect",
			ArchiveDenial
		>;
		"builtin:people/person.resolve-extra": HookSpec<
			{ personId: string },
			"collect",
			PersonBadge
		>;
	}
}
