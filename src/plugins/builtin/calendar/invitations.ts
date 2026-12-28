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
import { buildIcs } from "./ics.ts";
import { m } from "./i18n.gen.js";
import { attendee, sourceEvent } from "./schema.ts";
import {
	hashOf,
	icsOf,
	stableStringify,
	type StoredPayload,
	uidOf,
} from "./source.ts";
import type { AttendeeReply, CalendarAttendee } from "./types.ts";
import { instantOf, wallClockOf } from "./values.ts";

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

/** When an event is over: the end of its last day, or its end (without one, its start). */
export function endOf(payload: StoredPayload, zone: string): Temporal.Instant {
	const last = wallClockOf(payload.end ?? payload.start);
	return last instanceof Temporal.PlainDate
		? instantOf(last.add({ days: 1 }).toPlainDateTime(), zone)
		: instantOf(last, zone);
}

/** The times of an event as a text of one line, in the given language or that of the request. */
export function whenText(
	payload: Pick<StoredPayload, "start" | "end">,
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

/** What an attendee is told about: another date, time, place or title is worth a mail, another description is not. */
const saysOf = ({ title, start, end, location, url }: StoredPayload) =>
	hashOf(stableStringify({ title, start, end, location, url }));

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
	if (Temporal.Instant.compare(endOf(payload, zone), env.now()) <= 0) {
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

	// Everybody's names once per language, not once per mail.
	const named = new Map<string, CalendarAttendee[]>();
	const namesIn = async (locale: string) => {
		const names =
			named.get(locale) ??
			(await namedAttendees(db, env.people, sourceKey, locale));
		named.set(locale, names);
		return names;
	};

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
			whenText(payload, zone, locale),
			...(payload.location === undefined
				? []
				: [m.mail_where({ location: payload.location }, { locale })]),
			...(payload.url === undefined ? [] : [payload.url]),
			...(payload.description === undefined ? [] : ["", payload.description]),
			...(cancelled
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
		const ics = buildIcs(
			{
				...icsOf(payload),
				uid: uidOf(sourceKey, env.baseUrl),
				stamp: Temporal.Instant.from(source.updatedAt),
				sequence: source.revision,
				attendees: others,
				...(cancelled ? { status: "CANCELLED" } : {}),
			},
			zone,
		);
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
}

const drop = async (db: PluginDb, id: string) => {
	// Not somebody who was put back on the list meanwhile.
	await db
		.delete(attendee)
		.where(and(eq(attendee.id, id), eq(attendee.removed, true)));
};
