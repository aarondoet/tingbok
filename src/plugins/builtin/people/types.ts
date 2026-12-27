import type { HookSpec, I18nKey } from "@tingbok/plugin-sdk";
import type { Component } from "svelte";

/** A person as other plugins and the pickers see them: no email, no note. */
export interface PersonSummary {
	/** `P-<n>`, always the root after merges. */
	personId: string;
	handle?: string;
	displayName: string;
	kind: "member" | "guest" | "contact";
	archived: boolean;
	forgotten: boolean;
	/** Whether reminder mails may go to this person. */
	reminders: boolean;
}

export interface GroupSummary {
	groupId: string;
	handle: string;
	displayName: string;
	description?: string;
	archived: boolean;
	/** Whether reminder mails may reach people through this group. */
	reminders: boolean;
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

/**
 * What another plugin reads and writes in the registry, for whoever its code acts for: a reader needs
 * `builtin:people.read`, else the registry looks empty. The system reads and writes everything.
 */
export interface PeopleExports {
	getPerson(ref: PersonRef): Promise<PersonSummary | undefined>;
	resolveHandle(
		handle: string,
	): Promise<
		| ({ type: "person" } & PersonSummary)
		| ({ type: "people-group" } & GroupSummary)
		| undefined
	>;
	/** Refused without `builtin:people.manage`. */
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
	/** The vote weight of each active member of a group: the membership's weight, 1 without one. */
	memberWeights(
		groupId: string,
	): Promise<{ personId: string; weight: number }[]>;
	expand(handles: readonly string[]): Promise<PersonRef[]>;
	/** The mail addresses. Without `builtin:people.manage` every person is omitted. */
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

/**
 * What a `person.resolve-extra` handler returns: a badge on the person's card, which only managers of the
 * people directory see. The label is shown in the reader's language, with `text` as its value.
 */
export interface PersonBadge {
	label: I18nKey;
	text?: string;
}

/** A person's badge as the card and `PersonChip` (`badges`) show it. */
export interface PersonBadgeView {
	label: string;
	text?: string;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginClientExports {
		"builtin:people": {
			PersonPicker: Component<any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the picker's props are its own
			GroupPicker: Component<any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the picker's props are its own
			PersonChip: Component<any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- the chip's props are its own
		};
	}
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
