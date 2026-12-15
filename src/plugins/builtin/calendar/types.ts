/*
 * The public types of `builtin:calendar`: what other plugins pass to its exports, and what its exports answer.
 */
import type { I18nKey } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";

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

/** An event another plugin registers. `sourceKey` is `<pluginId>/<kind>:<entityId>` and stable for the entity. */
export interface CalendarEventInput {
	sourceKey: string;
	title: string;
	/** A `PlainDate` for an all-day event, otherwise a `PlainDateTime` (wall-clock values). */
	start: Temporal.PlainDate | Temporal.PlainDateTime;
	/** For an all-day event the last day (inclusive); otherwise the end time. */
	end?: Temporal.PlainDate | Temporal.PlainDateTime;
	description?: string;
	location?: string;
	url?: string;
	status?: "confirmed" | "tentative" | "cancelled";
	audience: CalendarAudience;
}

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
	/** Writes an event for everyone its audience names. Idempotent: the same source key updates the same event. */
	upsertEvent(input: CalendarEventInput, context?: unknown): Promise<void>;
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
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:calendar": CalendarExports;
	}
}
