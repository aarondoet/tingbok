/*
 * The public types of `builtin:calendar`: what other plugins pass to its exports, and what its exports answer.
 */
import type {
	HookSpec,
	I18nKey,
	PluginId,
	TimezoneContext,
} from "@tingbok/plugin-sdk";
import type { Component } from "svelte";
import type { EventItem } from "./EventRow.svelte";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import type { IcsEntry } from "./ics.ts";
import type { EventOccurrence } from "./listing.ts";

/**
 * Who receives an event. `users` and the members of `groups` (SSO group names) get it when they enabled its
 * source kind; `everyone` is every user who enabled the kind; `sharedCalendar` adds the instance's shared
 * calendar, when one is configured.
 */
export interface CalendarAudience {
	users?: string[];
	groups?: string[];
	everyone?: boolean;
	sharedCalendar?: boolean;
}

/** A reminder of an event: the reader's calendar app shows it this many minutes before the start. */
export interface CalendarReminder {
	/** A whole number from 0 (at the start) to 40320 (four weeks). An all-day event starts at midnight. */
	minutesBefore: number;
}

/** Whom an event invites: a person of the people directory, or somebody by their mail address. */
export type CalendarInvitee =
	| { personId: string }
	| {
			address: string;
			/** What the other attendees see. Without a name they see a guest; nobody is shown the address. */
			name?: string;
	  };

/** What an attendee answered. */
export type AttendeeReply = "accepted" | "declined" | "tentative";

/** An attendee as others see them. */
export interface CalendarAttendee {
	/** Stable for this attendee of this event. */
	id: string;
	/** Absent for somebody who was invited by address. */
	personId?: string;
	name: string;
	/** Absent until there is an answer. A new date or time asks everybody again. */
	reply?: AttendeeReply;
}

/** What an event says, wherever it is written to. */
export interface CalendarEventDetails {
	title: string;
	/** A `PlainDate` for an all-day event, otherwise a `PlainDateTime` (wall-clock values). */
	start: Temporal.PlainDate | Temporal.PlainDateTime;
	/** For an all-day event the last day (inclusive); otherwise the end time. */
	end?: Temporal.PlainDate | Temporal.PlainDateTime;
	description?: string;
	location?: string;
	url?: string;
	status?: "confirmed" | "tentative" | "cancelled";
	reminders?: CalendarReminder[];
}

/** An event another plugin registers. `sourceKey` is `<pluginId>/<kind>:<entityId>` and stable for the entity. */
export interface CalendarEventInput extends CalendarEventDetails {
	sourceKey: string;
	audience: CalendarAudience;
	/**
	 * Who is invited. Each gets a mail with the event and links to answer, another one when its date, time, place or
	 * title changes, and one when it is cancelled. The names are written only to the calendars of the attendees.
	 */
	attendees?: CalendarInvitee[];
}

/** A single event for one calendar (`createEvent`). */
export interface NewCalendarEvent extends CalendarEventDetails {
	calendarId: string;
	/** Who is invited (see `CalendarEventInput`). Attendees with an account also get the event in their calendar. */
	attendees?: CalendarInvitee[];
}

/**
 * An event as `event.before-write` shows it, before it is stored or sent to a calendar server. A handler may patch
 * what the event says (`CalendarEventDetails`), its `attendees` and, for an event of a plugin, its `audience`; a value
 * of `undefined` removes a detail. The other fields only say where the event comes from.
 */
export interface CalendarBeforeWrite {
	/** The plugin that writes the event; `builtin:calendar` for one that somebody typed into the calendar's form. */
	sender: PluginId;
	/** For an event a plugin registers (`upsertEvent`): its key. */
	sourceKey?: string | undefined;
	audience?: CalendarAudience | undefined;
	/** For a single event (`createEvent`): the calendar it goes to, and the user it is created for, if any. */
	calendarId?: string | undefined;
	createdBy?: string | undefined;
	context?: TimezoneContext | undefined;
	title: string;
	start: Temporal.PlainDate | Temporal.PlainDateTime;
	end?: Temporal.PlainDate | Temporal.PlainDateTime | undefined;
	description?: string | undefined;
	location?: string | undefined;
	url?: string | undefined;
	status?: "confirmed" | "tentative" | "cancelled" | undefined;
	reminders?: CalendarReminder[] | undefined;
	attendees?: CalendarInvitee[] | undefined;
}

/** An answer to an invitation (`attendee.replied`). */
export interface AttendeeReplied {
	sourceKey: string;
	/** Absent for somebody who was invited by address. */
	personId?: string | undefined;
	reply: AttendeeReply;
}

/** What a calendar block shows where a protocol is read: its events of now, or none for the captured list. */
export type EventsViewData = {
	events?: {
		id: string;
		title: string;
		start: string;
		end?: string;
		allDay: boolean;
		calendar: { name: string; scope: "user" | "shared" };
		flagged: boolean;
	}[];
};

/** What the page of a reply link shows. */
export interface InvitationPageData {
	/** `over` for an event that took place or was cancelled, `gone` for a link that leads to nothing. */
	state: "open" | "over" | "gone";
	title?: string;
	/** The times as text, in the zone of the event. */
	when?: string;
	location?: string;
	url?: string;
	description?: string;
	/** Whose invitation it is. */
	name?: string;
	reply?: AttendeeReply;
	attendees: CalendarAttendee[];
}

/** A source kind a plugin registers (`registerSourceKind`): users choose it in their calendar settings. */
export interface CalendarSourceKind {
	/** The kind's name within its plugin (`deadline`); the key is `<pluginId>/<id>`. */
	id: string;
	label: I18nKey;
	/** Whether users receive the kind before they choose anything. */
	defaultEnabled: boolean;
}

/**
 * What the account form of a calendar service asks for, such as its address or a key.
 */
export interface CalendarAccountField {
	/** A word of letters and digits, unique in the provider: `address`. */
	id: string;
	/** A message of the plugin. */
	label: I18nKey;
	hint?: I18nKey;
	/** `secret` is stored encrypted and never shown again; the others are shown in the list of accounts. */
	type?: "text" | "url" | "secret";
	/** Whether the account needs it; by default it does. */
	required?: boolean;
}

/** What is known of an account at a calendar service, by field. */
export interface CalendarAccountData {
	/** Shown to whoever owns the account, and part of the export of a person's data. */
	values: Readonly<Record<string, string>>;
	/** Stored encrypted and never shown: passwords, keys and the tokens of a sign-in. */
	secrets: Readonly<Record<string, string>>;
}

/** An account as a provider gets it with each call. */
export interface CalendarAccount extends CalendarAccountData {
	/**
	 * Replaces secrets that ran out, such as an access token. `fetch` gets the secrets stored now and answers the ones
	 * that changed. Calls for one account wait for each other on all instances, and when another call was faster, its
	 * secrets are answered without a second `fetch`. Answers all secrets; use them from then on. When a user's action is
	 * refused after the renewal, the renewed secrets are forgotten with it.
	 */
	renew(
		fetch: (
			secrets: Readonly<Record<string, string>>,
		) => Promise<Record<string, string>>,
	): Promise<Readonly<Record<string, string>>>;
}

/**
 * The sign-in at the service's own page, as OAuth has it. The service sends people back to `redirectUrl`, which is
 * the same for every provider of the instance: `<address of the app>/api/v1/plugins/builtin/calendar/sign-in`.
 */
export interface CalendarSignIn {
	/**
	 * The address of the page to send the person to. It must carry `state`, which the service gives back. `keep` is
	 * stored encrypted until then, for example the verifier of a code challenge.
	 */
	start(input: {
		state: string;
		redirectUrl: string;
		account: CalendarAccountData;
	}): Promise<{ url: string; keep?: Record<string, string> }>;
	/**
	 * Called once when the person is back, with the parameters of the address the service sent them to. Answers what
	 * the account holds from now on, in addition to its fields. When it throws, the account is not saved.
	 */
	finish(input: {
		query: Readonly<Record<string, string>>;
		redirectUrl: string;
		keep: Readonly<Record<string, string>>;
		account: CalendarAccountData;
	}): Promise<{
		values?: Record<string, string>;
		secrets?: Record<string, string>;
	}>;
}

/** An event for a calendar service, in the two forms a service may want. */
export interface CalendarWrite {
	calendarId: string;
	/** The id the event got when it was written first; absent for a new one. */
	id?: string;
	/** The version the event had after the last write, when the service gave one. */
	version?: string;
	/** The same for each write of the event: a retry after a lost answer must not create it twice. */
	uid: string;
	event: CalendarEventDetails;
	/**
	 * Who is invited, in the calendar of an attendee or of whoever created the event. The app sends the invitations: a
	 * service that would send its own must be told not to.
	 */
	attendees?: CalendarAttendee[];
	/** The time zone of the start and the end, unless the event is all day. */
	timeZone: string;
	/** The complete iCalendar text of the event. */
	ics: string;
}

/** An event a calendar service reports: as iCalendar text, or as what it says. */
export type CalendarServiceEvent = {
	id: string;
	version?: string;
} & (
	| {
			/** One event, with its changed occurrences if it recurs. */
			ics: string;
	  }
	| {
			uid: string;
			event: CalendarEventDetails;
			/** The time zone of the start and the end, unless the event is all day. */
			timeZone: string;
	  }
);

/** What changed in a calendar since the last time. */
export interface CalendarChanges {
	changed: CalendarServiceEvent[];
	/** The ids of the events that are gone. */
	removed: string[];
	/** The ids of all events, when the answer is about the whole calendar: any other event the app knows is gone. */
	all?: string[];
	/** Where this answer ends; it is given back the next time. */
	cursor?: string;
}

/**
 * A calendar service other than CalDAV, such as the web API of a calendar provider. People choose it when they add an
 * account. All calls run at system level. When one throws, the change is tried again later, or whoever saves the
 * account is told that the service cannot be reached; an `ActionAbort` gives a reason of your own. The message of an
 * error may be stored, so it must hold no secrets. Give up after a minute at most.
 *
 * While the plugin is switched off, its accounts stay, but nothing is read or written.
 */
export interface CalendarProvider {
	/** Lower-case words; the key of the provider is `<pluginId>/<id>`. */
	id: string;
	/** Its name in the settings, a message of the plugin. */
	label: I18nKey;
	/** What the form asks for. */
	fields?: readonly CalendarAccountField[];
	/** For a service with a sign-in page of its own: accounts are then connected there, after the form. */
	signIn?: CalendarSignIn;
	/** The calendars of an account that hold events. Also called to check an account before it is saved. */
	calendars(account: CalendarAccount): Promise<{ id: string; name: string }[]>;
	/**
	 * The changes of a calendar since `cursor`, or everything without one or when the service no longer knows it.
	 * `known` has the events the app holds with their versions, for a service that cannot report changes.
	 */
	changes(
		account: CalendarAccount,
		query: {
			calendarId: string;
			cursor?: string;
			known: ReadonlyMap<string, string | undefined>;
		},
	): Promise<CalendarChanges>;
	/**
	 * Creates or replaces an event. The app's version wins: `overwritten` says that somebody had changed the event at
	 * the service since `version`. An event that is gone is created again.
	 */
	write(
		account: CalendarAccount,
		write: CalendarWrite,
	): Promise<{ id: string; version?: string; overwritten?: boolean }>;
	/** Removes an event. One that is already gone is no error. */
	remove(
		account: CalendarAccount,
		event: { calendarId: string; id: string; version?: string },
	): Promise<void>;
}

/** A calendar as the exports name it. */
export interface CalendarRef {
	id: string;
	accountId: string;
	displayName: string;
	/** `user` for a calendar of one user's account, `shared` for an instance account's. */
	scope: "user" | "shared";
	pull: boolean;
	push: boolean;
	isDefault: boolean;
}

/** The exports of `builtin:calendar`, for other plugins (`ctx.plugins.get("builtin:calendar")`). */
export interface CalendarExports {
	/**
	 * Writes an event for everyone its audience names. Only at system level, like the other calls about the events of
	 * the calling plugin: the plugin decides who may change them. Idempotent: the same source key updates the same event.
	 * When another plugin refuses the event (`event.before-write`), it is not written, an earlier version of it is
	 * removed, and `refused` holds the reason.
	 */
	upsertEvent(
		input: CalendarEventInput,
		context?: TimezoneContext,
	): Promise<{ refused?: I18nKey }>;
	/**
	 * Creates a single event in a calendar the caller may write to (at system level: any calendar that receives
	 * events). Answers its key, and its id at the calendar service, for CalDAV its address. Its times are in the zone of
	 * `context`, by default the caller's. Not idempotent: each call creates an event.
	 */
	createEvent(
		input: NewCalendarEvent,
		context?: TimezoneContext,
	): Promise<{ sourceKey: string; href: string }>;
	/** Who is invited to an event of the calling plugin and what they answered, in the order they were given. */
	attendeesOf(sourceKey: string): Promise<CalendarAttendee[]>;
	/** The complete iCalendar text of the given events (one VEVENT each), as the subscription feed writes it. */
	buildICS(entries: IcsEntry[]): string;
	/** The source keys of the given events that were changed in a calendar and overwritten by the app. */
	flaggedSourceKeys(sourceKeys: string[]): Promise<string[]>;
	/**
	 * Removes an event from every calendar it was written to (or cancels it, per the instance setting). Its attendees
	 * are told that it is cancelled, unless `notify` is `false`.
	 */
	removeEvent(sourceKey: string, options?: { notify?: boolean }): Promise<void>;
	/** Registers a source kind of the calling plugin. Call it from the plugin's setup. */
	registerSourceKind(kind: CalendarSourceKind): void;
	/** Adds a calendar service. Call it with `ctx.plugins.extend` in your setup. */
	registerProvider(provider: CalendarProvider): void;
	/** The calendars a user may write to (with `writable`), their own and the shared ones they may read. */
	listCalendars(
		userId: string,
		options?: { writable?: boolean },
	): Promise<CalendarRef[]>;
	/** The user's default calendar, if one is set. */
	getDefaultCalendar(userId: string): Promise<CalendarRef | undefined>;
	/**
	 * The occurrences of the given calendars in `[from, to)`, from their mirrors (a stale mirror is refreshed in the
	 * background, never waited for). A user's own calendar needs `userId`; another user's or a missing one is refused
	 * with `calendar-not-found`.
	 */
	listEvents(query: {
		userId?: string;
		calendarIds: string[];
		from: Temporal.Instant;
		to: Temporal.Instant;
	}): Promise<EventOccurrence[]>;
	/** Queues a pull of each calendar the user has pulled now. */
	syncNow(userId: string): Promise<void>;
}

/** The components and snippets of `builtin:calendar` that other plugins mount in their pages. */
export interface CalendarClientExports {
	/** Chooses a calendar the user may use (`writable`: one that receives events). */
	CalendarPicker: Component<{
		value?: string;
		label?: string;
		writable?: boolean;
	}>;
	/** The name of a calendar with its scope, as text. */
	CalendarBadge: Component<{ name: string; scope: "user" | "shared" }>;
	/** Creates an event in a calendar the user may write to. */
	EventForm: Component<{ oncreated?: (href: string) => void }>;
	/** A list of events, one `EventRow` each (or the row component given). */
	EventList: Component<{
		events: EventItem[];
		row?: Component<{ event: EventItem }>;
	}>;
	/** The default row of `EventList`: one event's title, times and calendar. */
	EventRow: Component<{ event: EventItem }>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:calendar": CalendarExports;
	}
	interface PluginHookPoints {
		"builtin:calendar/event.before-write": HookSpec<
			CalendarBeforeWrite,
			"before"
		>;
		"builtin:calendar/attendee.replied": HookSpec<AttendeeReplied, "after">;
	}
	interface PluginClientExports {
		"builtin:calendar": CalendarClientExports;
	}
}
