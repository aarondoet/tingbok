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

/** What a person is made of besides their name, as an admin types it. */
export interface PersonDetails {
	email?: string;
	locale?: string;
	note?: string;
	/** Default: true. */
	reminders?: boolean;
}

/** A change of a person: what is absent stays, `null` empties a field. */
export interface PersonChange {
	displayName?: string;
	email?: string | null;
	locale?: string | null;
	note?: string | null;
	reminders?: boolean;
	/** The extra fields of plugins, by their key (`<plugin>/<id>`). */
	fields?: Readonly<Record<string, string | null>>;
}

export interface GroupMember {
	personId: string;
	role?: string;
	/** The vote weight; 1 without one. */
	weight?: number;
}

/** What a field's `check` returns to refuse a value. */
export interface FieldDenial {
	reason: I18nKey;
}

/**
 * An extra field of people. The plugin that registers it stores the values in its own tables; the People page shows
 * and edits them, and they are part of the CSV files and of the export of a person's data.
 *
 * `read` and `write` are always given the ids of people the registry knows. The registry calls `write` again after a
 * failure, so writing the same value twice is no error.
 */
export interface PersonField {
	/** Lower-case words, unique within the plugin (`phone`); the key is `<plugin>/<id>`. */
	id: string;
	label: I18nKey;
	hint?: I18nKey;
	/** `text` is one line of up to 200 characters, `multiline` up to 2000, `date` is `YYYY-MM-DD`. */
	type: "text" | "multiline" | "date" | "choice";
	/** The values of a `choice`. */
	options?: readonly { value: string; label: I18nKey }[];
	/**
	 * Who sees the values: those who manage the people (`managers`, the default), or everybody who may read the
	 * directory (`readers`). Only managers change them.
	 */
	visible?: "managers" | "readers";
	/** The values of these people; whoever has none is left out. */
	read(
		personIds: readonly string[],
	): Promise<ReadonlyMap<string, string>> | ReadonlyMap<string, string>;
	/** Refuses a value before it is written. `personId` is absent for a person who does not exist yet. */
	check?(input: {
		value: string;
		personId?: string;
	}): Promise<FieldDenial | undefined> | FieldDenial | undefined;
	/** Stores a value; `null` removes it, also when the person is merged or forgotten. */
	write(input: {
		personId: string;
		value: string | null;
	}): Promise<void> | void;
}

/** The value of an extra field, as whoever asks may see it. */
export interface PersonFieldValue {
	personId: string;
	/** `<plugin>/<id>`. */
	field: string;
	label: I18nKey;
	value: string;
}

/**
 * What another plugin reads and writes in the registry, for whoever its code acts for: a reader needs
 * `builtin:people.read`, else the registry looks empty. The system reads and writes everything.
 *
 * Every change needs `builtin:people.manage`. It is refused with an `ActionAbort`, whose reason is a text for the
 * user, or with `AccessDenied` for somebody without the permission. Where other plugins may object, an
 * `overrideReason` goes on anyway and is kept in the audit log.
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
	/** Members come from accounts: create a guest or contact and link it. */
	createPerson(
		input: {
			displayName: string;
			kind: "guest" | "contact";
			handle?: string;
		} & PersonDetails,
	): Promise<PersonRef>;
	updatePerson(personId: string, change: PersonChange): Promise<void>;
	archivePerson(
		personId: string,
		options?: { overrideReason?: string },
	): Promise<void>;
	restorePerson(personId: string): Promise<void>;
	/** Answers the person both are from now on. It cannot be undone. */
	mergePeople(input: {
		fromPersonId: string;
		intoPersonId: string;
		overrideReason?: string;
	}): Promise<PersonRef>;
	/** Makes a guest or contact the member of an account. */
	linkPerson(personId: string, userId: string): Promise<void>;
	/** Removes the personal data of a person. It cannot be undone. */
	forgetPerson(
		personId: string,
		options?: { overrideReason?: string },
	): Promise<void>;
	/** The people groups by name, archived ones only when asked for. */
	listGroups(options?: { includeArchived?: boolean }): Promise<GroupSummary[]>;
	createGroup(input: {
		handle: string;
		displayName: string;
		description?: string;
		/** Default: true. */
		reminders?: boolean;
	}): Promise<GroupRef>;
	updateGroup(
		groupId: string,
		change: {
			displayName?: string;
			description?: string | null;
			reminders?: boolean;
		},
	): Promise<void>;
	setGroupArchived(groupId: string, archived: boolean): Promise<void>;
	/** Replaces the members, in this order. */
	setMembers(groupId: string, members: readonly GroupMember[]): Promise<void>;
	/** Adds a member at the end, or changes the role and weight of one the group has. */
	addMember(groupId: string, member: GroupMember): Promise<void>;
	removeMember(groupId: string, personId: string): Promise<void>;
	/**
	 * Adds a field to people. Call it from the plugin's setup, and again when `builtin:people` is enabled later
	 * (`plugin.enable`); registering a field again replaces it.
	 */
	registerField(field: PersonField): void;
	/** The extra fields of these people that are filled in, those of every plugin. */
	fieldsOf(refs: readonly PersonRef[]): Promise<PersonFieldValue[]>;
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

/**
 * What a handler of `person.before-archive`, `person.before-merge` or `person.before-forget` returns to object. An
 * admin sees the reasons and can go on with a reason of their own.
 */
export interface PersonDenial {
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
	interface PluginSlots {
		/** On a person's card, below their groups; readers of the directory see it too. */
		"builtin:people/person.card": { personId: string };
		/** Below the members of the group that is open on the Groups page. */
		"builtin:people/people-group.card": { groupId: string };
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
			PersonDenial
		>;
		"builtin:people/person.before-merge": HookSpec<
			{ fromPersonId: string; intoPersonId: string },
			"collect",
			PersonDenial
		>;
		/** Also asked before a retention rule forgets somebody: that person is then kept. */
		"builtin:people/person.before-forget": HookSpec<
			{ personId: string },
			"collect",
			PersonDenial
		>;
		"builtin:people/person.resolve-extra": HookSpec<
			{ personId: string },
			"collect",
			PersonBadge
		>;
	}
}
