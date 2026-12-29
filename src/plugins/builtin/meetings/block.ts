/*
 * The `meeting` block of `builtin:meetings`: its front matter, the meeting's identity and how a date in it is
 * read. Pure: the server decides what a meeting means for its planned protocol.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";

/** The block type's name as a fence writes it. */
export const BLOCK_LANG = "meeting";

/** A meeting's identity as the compile assigns it: `N-<n>`. */
export const MEETING_ID = /^N-\d+$/;

/** A wall-clock date (`2026-12-24`) or date and time (`2026-12-24 19:00` or `2026-12-24T19:00`). */
export const MEETING_DATE = /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?$/;

/**
 * The date of a meeting as it is written: a `PlainDate` for a date alone, a `PlainDateTime` when a time of day
 * is given. Undefined for text that is not one of these forms or not a real date.
 */
export function parseMeetingDate(
	text: string,
): Temporal.PlainDate | Temporal.PlainDateTime | undefined {
	if (!MEETING_DATE.test(text)) return undefined;
	try {
		return text.length === 10
			? Temporal.PlainDate.from(text)
			: Temporal.PlainDateTime.from(text.replace(" ", "T"));
	} catch {
		return undefined;
	}
}

/** The longest online meeting URL. */
export const MEETING_URL_MAX = 2000;

/** Whether `text` is an absolute `https` URL without credentials in it. */
export function isMeetingUrl(text: string): boolean {
	try {
		const url = new URL(text);
		return (
			url.protocol === "https:" && url.username === "" && url.password === ""
		);
	} catch {
		return false;
	}
}

/**
 * Whether another plugin may supply `text` as the URL of a meeting: a URL a block could name, or one of this site
 * (`baseUrl`), which may run on plain `http`.
 */
export function isSuppliedUrl(text: string, baseUrl: string): boolean {
	if (text.length > MEETING_URL_MAX) return false;
	const { origin } = new URL(baseUrl);
	return isMeetingUrl(text) || text === origin || text.startsWith(`${origin}/`);
}

/** An online meeting URL: `https`, no credentials, at most 2000 characters. */
export const meetingUrl = v.pipe(
	v.string(),
	v.trim(),
	v.maxLength(MEETING_URL_MAX),
	v.check(isMeetingUrl, "meeting-url"),
);

const meetingDate = v.pipe(
	v.string(),
	v.check((text) => parseMeetingDate(text) !== undefined, "meeting-date"),
);

/**
 * The front matter of the block. `id` is set by the compile (absent on a new block); `date` is required; the
 * title, the location, the online meeting URL and the agenda items are optional and go to the planned protocol.
 */
export const meetingBlock = v.object({
	id: v.optional(
		v.pipe(v.string(), v.regex(MEETING_ID), v.metadata({ undocumented: true })),
	),
	date: meetingDate,
	title: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(200))),
	location: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(200))),
	url: v.optional(meetingUrl),
	agenda: v.optional(
		v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200))),
		[],
	),
});

export type MeetingBlockData = v.InferOutput<typeof meetingBlock>;

/** What a block says of its meeting. A text that is still being written may hold anything, or nothing. */
export type ShownMeeting = {
	date: string;
	title: string;
	location: string;
	/** Only a URL a block may name, since it becomes a link. */
	url: string;
	agenda: string[];
};

/** The fields of a block as the page and the exports show them; empty for what is not there or is not text. */
export function shownMeeting(
	attributes: Record<string, unknown>,
): ShownMeeting {
	const text = (value: unknown) => (typeof value === "string" ? value : "");
	const url = text(attributes.url).trim();
	return {
		date: text(attributes.date),
		title: text(attributes.title),
		location: text(attributes.location),
		url: isMeetingUrl(url) ? url : "",
		agenda: Array.isArray(attributes.agenda)
			? attributes.agenda.filter(
					(item): item is string => typeof item === "string",
				)
			: [],
	};
}
