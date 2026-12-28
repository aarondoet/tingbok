/*
 * Who an event invites, and what they answer. The list belongs to the source event and changes in its transaction,
 * under its lock. Somebody who stays on the list keeps their answer and their link, unless the event gets another
 * date or time: then everybody is asked again. Somebody who is taken off keeps the row until they were told (see
 * `invitations.ts`).
 *
 * People are named through the people directory, never by what is stored here, so a changed name shows at once. The
 * address of somebody who was invited by it is shown to nobody but whoever invited them.
 */
import { createHash, randomBytes } from "node:crypto";
import { ActionAbort, type PluginDb } from "@tingbok/plugin-sdk";
import { and, asc, eq, inArray } from "drizzle-orm";
import { m } from "./i18n.gen.js";
import { attendee, sourceEvent } from "./schema.ts";
import type {
	AttendeeReply,
	CalendarAttendee,
	CalendarInvitee,
} from "./types.ts";

export type AttendeeRow = typeof attendee.$inferSelect;

/** The people directory, as far as invitations need it. Everything is read at system level. */
export interface InvitedPeople {
	/** The person as the directory has them now (the root after merges); undefined for somebody it does not know. */
	person(
		personId: string,
	): Promise<{ personId: string; name: string } | undefined>;
	/** The account of a person. */
	userOf(personId: string): Promise<string | undefined>;
	/** The person of an account. */
	personOf(userId: string): Promise<string | undefined>;
	/** Where to write to these people, and in which language. Somebody without an address is left out. */
	addressesOf(
		personIds: readonly string[],
	): Promise<Map<string, { address: string; locale: string }>>;
}

/** What storing attendees needs. */
export interface AttendeeEnv {
	people: InvitedPeople;
	seal(plaintext: string, scope: string): string;
	open(sealed: string, scope: string): string;
}

/** The most attendees of one event. */
export const MAX_ATTENDEES = 1000;

const ADDRESS =
	/^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/;

/** Whether a text is a mail address that can be written to. */
export const isAddress = (text: string): boolean =>
	text.length <= 254 && ADDRESS.test(text);

/** An attendee as the event stores them: exactly one of `personId` and `address`. */
export interface StoredInvitee {
	personId: string | null;
	address: string | null;
	name: string | null;
}

/**
 * Checks a list and brings it into the stored form: each person and each address once, people by their current id.
 * A person the directory does not know, a wrong address and a list that is too long are refused.
 */
export async function inviteesOf(
	people: Pick<InvitedPeople, "person">,
	invitees: readonly CalendarInvitee[],
): Promise<StoredInvitee[]> {
	if (invitees.length > MAX_ATTENDEES) {
		throw new ActionAbort(m.error_too_many_attendees);
	}
	const found = new Map<string, StoredInvitee>();
	for (const invitee of invitees) {
		if ("personId" in invitee) {
			const person = await people.person(invitee.personId);
			if (person === undefined) throw new ActionAbort(m.error_attendee_unknown);
			const { personId } = person;
			found.set(`person:${personId}`, { personId, address: null, name: null });
			continue;
		}
		const address = invitee.address.trim().toLowerCase();
		if (!isAddress(address)) throw new ActionAbort(m.error_attendee_address);
		const name = invitee.name?.trim().slice(0, 100) || null;
		found.set(`address:${address}`, { personId: null, address, name });
	}
	return [...found.values()];
}

/** The scope of an attendee's token in `ctx.secrets`. */
const tokenScope = (id: string) => `attendee:${id}`;

const tokenHashOf = (token: string) =>
	createHash("sha256").update(token, "utf8").digest("hex");

/** The token of an attendee's reply link. */
export const tokenOf = (
	env: Pick<AttendeeEnv, "open">,
	row: Pick<AttendeeRow, "id" | "token">,
): string => env.open(row.token, tokenScope(row.id));

/** Whether two entries of lists are the same person or address. */
export const same = (a: StoredInvitee, b: StoredInvitee) =>
	a.personId === b.personId && a.address === b.address;

/**
 * Replaces the attendees of an event, in its transaction. With `askAgain` nobody has answered any more, because the
 * event is at another time. Answers whether there is anybody to tell something.
 */
export async function storeAttendees(
	tx: PluginDb,
	env: AttendeeEnv,
	sourceKey: string,
	invitees: readonly StoredInvitee[],
	{ askAgain, stamp }: { askAgain: boolean; stamp: string },
): Promise<{ invites: boolean }> {
	const rows = await tx
		.select()
		.from(attendee)
		.where(eq(attendee.sourceKey, sourceKey));
	for (const row of rows) {
		if (row.removed || invitees.some((invitee) => same(invitee, row))) continue;
		await tx
			.update(attendee)
			.set({ removed: true, reply: null, repliedAt: null })
			.where(eq(attendee.id, row.id));
	}
	for (const [position, invitee] of invitees.entries()) {
		const row = rows.find((item) => same(invitee, item));
		if (row !== undefined) {
			await tx
				.update(attendee)
				.set({
					position,
					name: invitee.name,
					removed: false,
					...(askAgain ? { reply: null, repliedAt: null } : {}),
				})
				.where(eq(attendee.id, row.id));
			continue;
		}
		const id = crypto.randomUUID();
		const token = randomBytes(24).toString("base64url");
		await tx.insert(attendee).values({
			id,
			sourceKey,
			position,
			...invitee,
			tokenHash: tokenHashOf(token),
			token: env.seal(token, tokenScope(id)),
			createdAt: stamp,
		});
	}
	return { invites: rows.length > 0 || invitees.length > 0 };
}

/** The attendees of an event in their order, without those who were taken off. */
export async function attendeesOf(
	db: PluginDb,
	sourceKey: string,
): Promise<AttendeeRow[]> {
	return db
		.select()
		.from(attendee)
		.where(and(eq(attendee.sourceKey, sourceKey), eq(attendee.removed, false)))
		.orderBy(asc(attendee.position), asc(attendee.id));
}

/** What the others see of an attendee: the name in the directory, or the one that was given with the address. */
export async function nameOf(
	people: Pick<InvitedPeople, "person">,
	row: Pick<AttendeeRow, "personId" | "name">,
	locale?: string,
): Promise<string> {
	const person =
		row.personId === null ? undefined : await people.person(row.personId);
	return (
		person?.name ??
		row.name ??
		m.attendee_guest({}, locale === undefined ? {} : { locale })
	);
}

/** The attendees of an event as others see them. */
export async function namedAttendees(
	db: PluginDb,
	people: Pick<InvitedPeople, "person">,
	sourceKey: string,
	locale?: string,
): Promise<CalendarAttendee[]> {
	const named: CalendarAttendee[] = [];
	for (const row of await attendeesOf(db, sourceKey)) {
		named.push({
			id: row.id,
			...(row.personId === null ? {} : { personId: row.personId }),
			name: await nameOf(people, row, locale),
			...(row.reply === null ? {} : { reply: row.reply }),
		});
	}
	return named;
}

/**
 * Who an event invites, for the form of whoever created it. An address without a name is shown as it is, because its
 * creator typed it and has to tell it from others.
 */
export async function invitedByCreator(
	db: PluginDb,
	people: Pick<InvitedPeople, "person">,
	sourceKey: string,
): Promise<{ id: string; name: string }[]> {
	const invited: { id: string; name: string }[] = [];
	for (const row of await attendeesOf(db, sourceKey)) {
		invited.push({
			id: row.id,
			name:
				row.name === null && row.address !== null
					? row.address
					: await nameOf(people, row),
		});
	}
	return invited;
}

/**
 * The accounts of the people an event invites who did not decline, for the calendars it is written to besides the one
 * it was created in.
 */
export async function attendingUsers(
	db: PluginDb,
	people: Pick<InvitedPeople, "userOf">,
	sourceKey: string,
): Promise<string[]> {
	const users: string[] = [];
	for (const row of await attendeesOf(db, sourceKey)) {
		if (row.personId === null || row.reply === "declined") continue;
		const userId = await people.userOf(row.personId);
		if (userId !== undefined) users.push(userId);
	}
	return users;
}

/** The attendee a reply link belongs to, with the event. */
export async function attendeeOfToken(
	db: PluginDb,
	token: string,
): Promise<
	{ row: AttendeeRow; source: typeof sourceEvent.$inferSelect } | undefined
> {
	const [found] = await db
		.select({ row: attendee, source: sourceEvent })
		.from(attendee)
		.innerJoin(sourceEvent, eq(sourceEvent.sourceKey, attendee.sourceKey))
		.where(
			and(
				eq(attendee.tokenHash, tokenHashOf(token)),
				eq(attendee.removed, false),
			),
		);
	return found;
}

/** The invitations of a person, with their events. */
export async function invitationsOf(
	db: PluginDb,
	personId: string,
): Promise<{ row: AttendeeRow; source: typeof sourceEvent.$inferSelect }[]> {
	return db
		.select({ row: attendee, source: sourceEvent })
		.from(attendee)
		.innerJoin(sourceEvent, eq(sourceEvent.sourceKey, attendee.sourceKey))
		.where(
			and(
				eq(attendee.personId, personId),
				eq(attendee.removed, false),
				eq(sourceEvent.removed, false),
			),
		);
}

/** Stores an answer. Answers whether it is another one than before. */
export async function storeReply(
	tx: PluginDb,
	id: string,
	reply: AttendeeReply,
	stamp: string,
): Promise<boolean> {
	const [row] = await tx
		.select({ reply: attendee.reply })
		.from(attendee)
		.where(eq(attendee.id, id))
		.for("update");
	if (row === undefined || row.reply === reply) return false;
	await tx
		.update(attendee)
		.set({ reply, repliedAt: stamp })
		.where(eq(attendee.id, id));
	return true;
}

/** Follows a merge of two people: one invitation per event is left, the one of whoever answered. */
export async function mergeAttendees(
	db: PluginDb,
	fromPersonId: string,
	intoPersonId: string,
): Promise<void> {
	await db.transaction(async (tx) => {
		const rows = await tx
			.select()
			.from(attendee)
			.where(inArray(attendee.personId, [fromPersonId, intoPersonId]))
			.for("update");
		for (const from of rows) {
			if (from.personId !== fromPersonId) continue;
			const into = rows.find(
				(row) =>
					row.personId === intoPersonId && row.sourceKey === from.sourceKey,
			);
			if (into !== undefined) {
				const keep = into.reply === null && from.reply !== null ? from : into;
				await tx
					.delete(attendee)
					.where(eq(attendee.id, keep === into ? from.id : into.id));
				if (keep === into) continue;
			}
			await tx
				.update(attendee)
				.set({ personId: intoPersonId })
				.where(eq(attendee.id, from.id));
		}
	});
}

/** Removes the invitations of a person who was forgotten. */
export async function forgetAttendee(
	db: PluginDb,
	personId: string,
): Promise<void> {
	await db.delete(attendee).where(eq(attendee.personId, personId));
}

/**
 * The attendees for a copy of the event that belongs to a user: only an attendee and whoever created the event see who
 * else is invited. Undefined for everybody else, and for a calendar that is shared.
 */
export async function attendeesFor(
	db: PluginDb,
	people: Pick<InvitedPeople, "person" | "userOf">,
	source: { sourceKey: string; createdBy: string | null },
	userId: string | null,
): Promise<CalendarAttendee[] | undefined> {
	if (userId === null) return undefined;
	const named = await namedAttendees(db, people, source.sourceKey);
	if (named.length === 0) return undefined;
	if (source.createdBy === userId) return named;
	for (const { personId } of named) {
		if (personId !== undefined && (await people.userOf(personId)) === userId) {
			return named;
		}
	}
	return undefined;
}
