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
}

/** A single event for one calendar (`createEvent`). The app does not follow it afterwards. */
export interface NewCalendarEvent extends CalendarEventDetails {
	calendarId: string;
}

/**
 * An event as `event.before-write` shows it, before it is stored or sent to a calendar server. A handler may patch
 * what the event says (`CalendarEventDetails`) and, for an event of a plugin, its `audience`; a value of `undefined`
 * removes a detail. The other fields only say where the event comes from.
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

/** A source kind a plugin registers (`registerSourceKind`): users choose it in their calendar settings. */
export interface CalendarSourceKind {
	/** The kind's name within its plugin (`deadline`); the key is `<pluginId>/<id>`. */
	id: string;
	label: I18nKey;
	/** Whether users receive the kind before they choose anything. */
	defaultEnabled: boolean;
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
	 * events) and answers its address on the calendar server. Its times are in the zone of `context`, by default the
	 * caller's. Not idempotent: each call creates an event, which the app does not change or remove afterwards.
	 */
	createEvent(
		input: NewCalendarEvent,
		context?: TimezoneContext,
	): Promise<{ href: string }>;
	/** The complete iCalendar text of the given events (one VEVENT each), as the subscription feed writes it. */
	buildICS(entries: IcsEntry[]): string;
	/** The source keys of the given events that were changed in a calendar and overwritten by the app. */
	flaggedSourceKeys(sourceKeys: string[]): Promise<string[]>;
	/** Removes an event from every calendar it was written to (or cancels it, per the instance setting). */
	removeEvent(sourceKey: string): Promise<void>;
	/** Registers a source kind of the calling plugin. Call it from the plugin's setup. */
	registerSourceKind(kind: CalendarSourceKind): void;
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
	}
	interface PluginClientExports {
		"builtin:calendar": CalendarClientExports;
	}
}
