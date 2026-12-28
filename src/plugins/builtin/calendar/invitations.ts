/*
 * The mails to the people an event invites: the invitation, a mail when the event changes, and one when it is
 * cancelled or somebody is taken off the list. Every mail holds the event as a calendar file and the links to answer.
 *
 * One job per event compares what each attendee was last told (`told`) with what the event says now, so changes that
 * follow each other quickly make one mail, and a job that runs twice sends nothing twice: a mail is queued under a key
 * made of the attendee and the version of the event. Without a mail plugin that can send, nobody is told; the pages of
 * the app show the invitation all the same.
 */
import type { PluginDb, TimezoneContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq } from "drizzle-orm";
import {
	type AttendeeEnv,
	type AttendeeRow,
	namedAttendees,
	tokenOf,
} from "./attendees.ts";
import { buildICS, type IcsEntry } from "./ics.ts";
import { m } from "./i18n.gen.js";
import { attendee, sourceEvent } from "./schema.ts";
import {
	icsOf,
	stableStringify,
	type StoredDetails,
	type StoredPayload,
} from "./payload.ts";
import { repeatText } from "./repeats.ts";
import { lastEndOf, upcomingDates } from "./series.ts";
import { hashOf, uidOf } from "./source.ts";
import type { AttendeeReply, CalendarAttendee } from "./types.ts";
import { wallClockOf } from "./values.ts";

/** The part of the mail plugin the invitations use. */
export interface InvitationMail {
	isConfigured(): Promise<boolean>;
	sendMail(input: {
		to: string;
		subject: string;
		text: string;
		locale: string;
		attachments: {
			filename: string;
			content: Uint8Array;
			contentType: string;
		}[];
		idempotencyKey: string;
	}): Promise<unknown>;
}

export interface InvitationEnv extends AttendeeEnv {
	now(): Temporal.Instant;
	baseUrl: string;
	zoneOf(context: TimezoneContext | null): Promise<string>;
	/** Undefined while the mail plugin is off. */
	mail(): InvitationMail | undefined;
	/** Tells the operator that somebody could not be written to. */
	failed(error: unknown, attendeeId: string): void;
}

/** The language for somebody nobody knows more about. */
const DEFAULT_LOCALE = "en";

/** Where an attendee answers without signing in. */
export function replyLink(
	baseUrl: string,
	token: string,
	reply: AttendeeReply,
): string {
	const query = new URLSearchParams({ token, reply });
	return `${baseUrl.replace(/\/$/, "")}/p/x/builtin/calendar/reply?${query.toString()}`;
}

/** The times of an event as a text of one line, in the given language or that of the request. */
export function whenText(
	payload: Pick<StoredDetails, "start" | "end">,
	zone: string,
	locale?: string,
): string {
	const options = locale === undefined ? {} : { locale };
	const start = wallClockOf(payload.start);
	const end = payload.end === undefined ? undefined : wallClockOf(payload.end);
	if (start instanceof Temporal.PlainDate) {
		return end === undefined || payload.end === payload.start
			? m.event_all_day({ day: start }, options)
			: m.event_all_days(
					{ first: start, last: end as Temporal.PlainDate },
					options,
				);
	}
	return end === undefined
		? m.mail_when({ start, zone }, options)
		: m.mail_when_until(
				{ start, end: end as Temporal.PlainDateTime, zone },
				options,
			);
}

/** What an attendee is told of a date: another day, time, place or title is worth a mail, another description is not. */
const toldOf = ({
	title,
	start,
	end,
	location,
	url,
	status,
}: StoredDetails) => ({
	title,
	start,
	end,
	location,
	url,
	// Only a date of a series can be cancelled and still be written; the whole event has mails of its own for that.
	cancelled: status === "cancelled" ? true : undefined,
});

/** The hash of what an event says to its attendees. */
export const saysOf = ({ recurrence, ...details }: StoredPayload): string =>
	hashOf(
		stableStringify({
			...toldOf({ ...details, status: "confirmed" }),
			recurrence: recurrence && {
				rule: recurrence.rule,
				exceptions: recurrence.exceptions.map(({ at, event }) => ({
					at,
					event: event && toldOf(event),
				})),
			},
		}),
	);

/** The most changed dates a mail names. */
const MAX_NAMED = 20;

/** When an event takes place: for a series its next date, how it repeats, and the dates to come that differ. */
export function whenParts(
	payload: StoredPayload,
	zone: string,
	now: Temporal.Instant,
	locale?: string,
): { next?: string; repeats?: string; differing: string[] } {
	const { recurrence } = payload;
	if (recurrence === undefined) {
		return { next: whenText(payload, zone, locale), differing: [] };
	}
	const options = locale === undefined ? {} : { locale };
	const [next] = upcomingDates(payload, zone, now, 1);
	const today = now.toZonedDateTimeISO(zone).toPlainDate().toString();
	return {
		...(next === undefined ? {} : { next: whenText(next.event, zone, locale) }),
		repeats: repeatText(
			recurrence.rule,
			Temporal.PlainDate.from(payload.start.slice(0, 10)),
			options,
		),
		differing: recurrence.exceptions
			.filter(({ at, event }) => at >= today || (event?.start ?? "") >= today)
			.slice(0, MAX_NAMED)
			.map(({ at, event }) => {
				const day = Temporal.PlainDate.from(at.slice(0, 10));
				if (event === undefined || event.status === "cancelled") {
					return m.series_left_out({ day }, options);
				}
				const changed = [
					...(event.title === payload.title ? [] : [event.title]),
					whenText(event, zone, locale),
					...(event.location === undefined ||
					event.location === payload.location
						? []
						: [event.location]),
				];
				return m.series_changed({ day, now: changed }, options);
			}),
	};
}

/** The same as the lines of a mail. */
function whenLines(
	payload: StoredPayload,
	zone: string,
	now: Temporal.Instant,
	locale: string,
): string[] {
	const { next, repeats, differing } = whenParts(payload, zone, now, locale);
	return [
		...(next === undefined ? [] : [next]),
		...(repeats === undefined
			? []
			: [m.series_repeats({ text: repeats }, { locale })]),
		...(differing.length === 0
			? []
			: [m.series_exceptions({}, { locale }), ...differing]),
	];
}

type Kind = "invitation" | "change" | "cancellation";

/** What an attendee has to be told now, if anything. */
function kindFor(
	row: Pick<AttendeeRow, "told" | "removed">,
	live: boolean,
	says: string,
): Kind | undefined {
	if (!live || row.removed) {
		return row.told === null ? undefined : "cancellation";
	}
	if (row.told === null) return "invitation";
	return row.told === says ? undefined : "change";
}

const SUBJECTS = {
	invitation: m.mail_subject_invitation,
	change: m.mail_subject_change,
	cancellation: m.mail_subject_cancellation,
} satisfies Record<Kind, unknown>;

const INTROS = {
	invitation: m.mail_intro_invitation,
	change: m.mail_intro_change,
	cancellation: m.mail_intro_cancellation,
} satisfies Record<Kind, unknown>;

/** Sends what the attendees of an event have not been told yet. */
export async function runInvitations(
	db: PluginDb,
	env: InvitationEnv,
	sourceKey: string,
): Promise<void> {
	const [source] = await db
		.select()
		.from(sourceEvent)
		.where(eq(sourceEvent.sourceKey, sourceKey));
	if (source === undefined) return;
	const rows = await db
		.select()
		.from(attendee)
		.where(eq(attendee.sourceKey, sourceKey))
		.orderBy(asc(attendee.position), asc(attendee.id));
	const payload = source.payload as StoredPayload;
	const live = !source.removed && payload.status !== "cancelled";
	const says = saysOf(payload);
	const due = rows.flatMap((row) => {
		const kind = kindFor(row, live, says);
		return kind === undefined ? [] : [{ row, kind }];
	});
	// Somebody who was taken off before they were told anything needs no mail.
	for (const row of rows) {
		if (row.removed && row.told === null) await drop(db, row.id);
	}
	if (due.length === 0) return;
	const zone = await env.zoneOf(source.context);
	const now = env.now();
	const end = lastEndOf(payload, zone);
	const over = end !== undefined && Temporal.Instant.compare(end, now) <= 0;
	const today = now.toZonedDateTimeISO(zone).toPlainDate().toString();
	// Dates to come that a change took away are worth telling although nothing is left to come.
	if (over && !(source.pendingUntil !== null && source.pendingUntil >= today)) {
		// It took place, or would have: there is nothing left to tell.
		if (source.removed) {
			await db.delete(attendee).where(eq(attendee.sourceKey, sourceKey));
		}
		return;
	}
	const mail = env.mail();
	if (mail === undefined || !(await mail.isConfigured())) return;
	const known = await env.people.addressesOf(
		due.flatMap(({ row }) => (row.personId === null ? [] : [row.personId])),
	);

	const open = upcomingDates(payload, zone, now, 1).length > 0;
	// Everybody's names once per language, not once per mail.
	const named = new Map<string, CalendarAttendee[]>();
	const namesIn = async (locale: string) => {
		const names =
			named.get(locale) ??
			(await namedAttendees(db, env.people, sourceKey, locale));
		named.set(locale, names);
		return names;
	};

	const entryOf = (
		of: typeof sourceEvent.$inferSelect,
		rest: Partial<IcsEntry["event"]>,
	): IcsEntry => ({
		event: {
			...icsOf(of.payload as StoredPayload),
			uid: uidOf(of.sourceKey, env.baseUrl),
			stamp: Temporal.Instant.from(of.updatedAt),
			sequence: of.revision,
			...rest,
		},
		zone,
	});
	// A series that another one was split into: whoever imported that one needs its new end as well.
	const [origin] =
		source.follows === null
			? []
			: await db
					.select()
					.from(sourceEvent)
					.where(
						and(
							eq(sourceEvent.sourceKey, source.follows),
							eq(sourceEvent.removed, false),
						),
					);

	let failure: unknown;
	for (const { row, kind } of due) {
		const to =
			row.personId === null
				? { address: row.address!, locale: DEFAULT_LOCALE }
				: known.get(row.personId);
		// Nobody can write to a person without an address; they see the invitation in the app, if they have an account.
		if (to === undefined) {
			if (row.removed) await drop(db, row.id);
			continue;
		}
		const { address, locale } = to;
		const cancelled = kind === "cancellation";
		const others = cancelled ? [] : await namesIn(locale);
		const link = (reply: AttendeeReply) =>
			replyLink(env.baseUrl, tokenOf(env, row), reply);
		const lines = [
			INTROS[kind]({}, { locale }),
			"",
			payload.title,
			...whenLines(payload, zone, now, locale),
			...(payload.location === undefined
				? []
				: [m.mail_where({ location: payload.location }, { locale })]),
			...(payload.url === undefined ? [] : [payload.url]),
			...(payload.description === undefined ? [] : ["", payload.description]),
			...(cancelled || !open
				? []
				: [
						"",
						m.mail_attendees(
							{ names: others.map(({ name }) => name) },
							{ locale },
						),
						"",
						m.mail_accept({ link: link("accepted") }, { locale }),
						m.mail_tentative({ link: link("tentative") }, { locale }),
						m.mail_decline({ link: link("declined") }, { locale }),
					]),
		];
		const ics = buildICS([
			...(kind !== "change" || origin === undefined
				? []
				: [entryOf(origin, {})]),
			entryOf(source, {
				attendees: others,
				...(cancelled ? { status: "CANCELLED" } : {}),
			}),
		]);
		try {
			await mail.sendMail({
				to: address,
				subject: SUBJECTS[kind]({ title: payload.title }, { locale }),
				text: `${lines.join("\n")}\n`,
				locale,
				attachments: [
					{
						filename: "event.ics",
						content: new TextEncoder().encode(ics),
						contentType: "text/calendar; charset=utf-8",
					},
				],
				idempotencyKey: `event:${row.id}:${source.revision}:${kind}`,
			});
		} catch (error) {
			// The others get theirs now; the job runs again for this one.
			env.failed(error, row.id);
			failure = error;
			continue;
		}
		if (row.removed) await drop(db, row.id);
		else {
			await db
				.update(attendee)
				.set({ told: cancelled ? null : says })
				.where(eq(attendee.id, row.id));
		}
	}
	if (failure !== undefined) throw failure;
	await db
		.update(sourceEvent)
		.set({ pendingUntil: null })
		.where(
			and(
				eq(sourceEvent.sourceKey, sourceKey),
				eq(sourceEvent.revision, source.revision),
			),
		);
}

const drop = async (db: PluginDb, id: string) => {
	// Not somebody who was put back on the list meanwhile.
	await db
		.delete(attendee)
		.where(and(eq(attendee.id, id), eq(attendee.removed, true)));
};
