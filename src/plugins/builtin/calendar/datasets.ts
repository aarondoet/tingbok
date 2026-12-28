/*
 * The plugin's datasets (`ctx.datasets`), which stay out of the instance export:
 *
 * - `accounts`: the calendar accounts of the users with their calendars. It never holds a secret and cannot be
 *   purged: an account is its user's own setting. The accounts the instance shares belong to nobody and are left out.
 * - `events`: the events users created in the app, with whom they invited. Its age counts from the end of the event
 *   or of the last date of a series (one without an end is never over),
 *   and purging deletes what the app keeps of an event that is over, with its invitations. The copies in the calendars
 *   stay.
 * - `invitations`: the events a person is invited to, with their answer. An invitation goes with its event.
 */
import {
	type DatasetRef,
	type DatasetSummaryOptions,
	type Datasets,
	summarySection,
	type TimezoneContext,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	and,
	asc,
	eq,
	getTableColumns,
	gt,
	inArray,
	isNotNull,
	lt,
} from "drizzle-orm";
import * as v from "valibot";
import { whenText } from "./invitations.ts";
import { m } from "./i18n.gen.js";
import type { ProviderEnv } from "./providers.ts";
import { repeatText } from "./repeats.ts";
import { replyText } from "./replies.ts";
import {
	account,
	attendee,
	calendar,
	link,
	REPLIES,
	sourceEvent,
	task,
} from "./schema.ts";
import type { StoredPayload } from "./payload.ts";
import { lastEndOf } from "./series.ts";

const AccountData = v.object({
	label: v.string(),
	/** The calendar service, and what it knows of the account by field; its secrets are left out. */
	provider: v.string(),
	values: v.record(v.string(), v.string()),
	calendars: v.array(
		v.object({
			displayName: v.string(),
			href: v.string(),
			/** Whether the app shows its events, and whether it writes events to it. */
			pull: v.boolean(),
			push: v.boolean(),
			isDefault: v.boolean(),
		}),
	),
});

const eventFields = {
	title: v.string(),
	/** Wall-clock text in `timeZone`; a date for an all-day event. */
	start: v.string(),
	end: v.nullable(v.string()),
	timeZone: v.string(),
	location: v.nullable(v.string()),
	/** For a series, whose first date `start` and `end` are: how it repeats, and the dates that differ. */
	recurrence: v.nullable(
		v.object({
			/** An RFC 5545 `RRULE`. */
			rule: v.string(),
			exceptions: v.array(
				v.object({
					/** The start the rule gives. */
					at: v.string(),
					/** What this date says instead; null when it was left out. */
					event: v.nullable(
						v.object({
							title: v.string(),
							start: v.string(),
							end: v.nullable(v.string()),
							location: v.nullable(v.string()),
						}),
					),
				}),
			),
		}),
	),
};
const reply = v.nullable(v.picklist(REPLIES));

const EventData = v.object({
	...eventFields,
	description: v.nullable(v.string()),
	url: v.nullable(v.string()),
	/** Who is invited: people by their id, others by their address. */
	attendees: v.array(
		v.object({
			personId: v.nullable(v.string()),
			address: v.nullable(v.string()),
			name: v.nullable(v.string()),
			reply,
		}),
	),
});

const InvitationData = v.object({
	...eventFields,
	reply,
	repliedAt: v.nullable(v.string()),
});

const eventOf = (payload: StoredPayload, timeZone: string) => ({
	title: payload.title,
	start: payload.start,
	end: payload.end ?? null,
	timeZone,
	location: payload.location ?? null,
	recurrence:
		payload.recurrence === undefined
			? null
			: {
					rule: payload.recurrence.rule,
					exceptions: payload.recurrence.exceptions.map(({ at, event }) => ({
						at,
						event:
							event === undefined
								? null
								: {
										title: event.title,
										start: event.start,
										end: event.end ?? null,
										location: event.location ?? null,
									},
					})),
				},
});

/** When and where, for a summary. */
const placeRows = (
	data: ReturnType<typeof eventOf>,
	options: DatasetSummaryOptions,
): [string, string | null][] => [
	[
		m.export_when({}, options),
		whenText(
			{ start: data.start, ...(data.end === null ? {} : { end: data.end }) },
			data.timeZone,
			options.locale,
		),
	],
	[
		m.export_repeats({}, options),
		data.recurrence === null
			? null
			: repeatText(
					data.recurrence.rule,
					Temporal.PlainDate.from(data.start.slice(0, 10)),
					options,
				),
	],
	[m.export_location({}, options), data.location],
];

const refOf = (row: typeof account.$inferSelect): DatasetRef => ({
	id: row.id,
	at: Temporal.Instant.from(row.createdAt),
	// A user's account always has its owner (a check of the table).
	owners: { user: [row.ownerId!] },
});

/** What the datasets need of the plugin. */
export interface DatasetEnv extends Pick<ProviderEnv, "providerOf"> {
	/** The zone of an event. */
	zoneOf(context: TimezoneContext | null): Promise<string>;
	now(): Temporal.Instant;
}

export function registerDatasets(
	datasets: Datasets,
	{ providerOf, zoneOf, now }: DatasetEnv,
): void {
	datasets.register({
		name: "accounts",
		label: m.accounts_heading,
		owners: ["user"],
		schemaVersion: 2,
		schema: AccountData,
		bulkExport: false,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(account)
				.where(
					and(
						eq(account.scope, "user"),
						cursor === undefined ? undefined : gt(account.id, cursor),
						owner === undefined ? undefined : eq(account.ownerId, owner.id),
						olderThan === undefined
							? undefined
							: lt(
									account.createdAt,
									olderThan.toString({ smallestUnit: "millisecond" }),
								),
					),
				)
				.orderBy(asc(account.id))
				.limit(limit + 1);
			const refs = rows.slice(0, limit).map(refOf);
			return {
				refs,
				...(rows.length > limit ? { cursor: refs.at(-1)!.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(account)
				.where(and(eq(account.scope, "user"), inArray(account.id, [...ids])));
			const calendars = await db
				.select()
				.from(calendar)
				.where(inArray(calendar.accountId, [...ids]))
				.orderBy(asc(calendar.displayName), asc(calendar.id));
			return rows.map((row) => ({
				...refOf(row),
				updatedAt: Temporal.Instant.from(row.updatedAt),
				data: {
					label: row.label,
					provider: row.provider,
					values: row.values,
					calendars: calendars
						.filter((entry) => entry.accountId === row.id)
						.map(({ displayName, href, pull, push, isDefault }) => ({
							displayName,
							href,
							pull,
							push,
							isDefault,
						})),
				},
			}));
		},
		disclose: async ({ data }) => ({ data, others: 0, internal: 0 }),
		summarize({ data }, options) {
			const provider = providerOf(data.provider);
			return summarySection(m.export_account({ label: data.label }, options), [
				[
					m.account_service({}, options),
					provider?.label({}, options) ?? data.provider,
				],
				...Object.entries(data.values).map(([id, value]): [string, string] => [
					provider?.fields
						?.find((field) => field.id === id)
						?.label({}, options) ?? id,
					value,
				]),
				[
					m.export_calendars({}, options),
					data.calendars.map((entry) => entry.displayName).join(", "),
				],
			]);
		},
	});

	const endless = (row: typeof sourceEvent.$inferSelect) =>
		lastEndOf(row.payload as StoredPayload, "UTC") === undefined;
	const eventRef = async (
		row: typeof sourceEvent.$inferSelect,
	): Promise<DatasetRef> => ({
		id: row.sourceKey,
		// A series without an end is never over.
		at:
			lastEndOf(row.payload as StoredPayload, await zoneOf(row.context)) ??
			now(),
		owners: { user: [row.createdBy!] },
	});
	datasets.register({
		name: "events",
		label: m.events_created,
		owners: ["user"],
		schemaVersion: 2,
		schema: EventData,
		bulkExport: false,
		// When an event ends depends on its zone, so a page may answer fewer references than asked for, with a cursor.
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(sourceEvent)
				.where(
					and(
						isNotNull(sourceEvent.createdBy),
						cursor === undefined
							? undefined
							: gt(sourceEvent.sourceKey, cursor),
						owner === undefined
							? undefined
							: eq(sourceEvent.createdBy, owner.id),
					),
				)
				.orderBy(asc(sourceEvent.sourceKey))
				.limit(limit + 1);
			const refs = await Promise.all(rows.slice(0, limit).map(eventRef));
			return {
				refs: refs.filter(
					({ at }) =>
						olderThan === undefined ||
						Temporal.Instant.compare(at, olderThan) < 0,
				),
				...(rows.length > limit ? { cursor: refs.at(-1)!.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(sourceEvent)
				.where(
					and(
						isNotNull(sourceEvent.createdBy),
						inArray(sourceEvent.sourceKey, [...ids]),
					),
				);
			const invited = await db
				.select()
				.from(attendee)
				.where(
					and(
						inArray(attendee.sourceKey, [...ids]),
						eq(attendee.removed, false),
					),
				)
				.orderBy(asc(attendee.position), asc(attendee.id));
			return Promise.all(
				rows.map(async (row) => {
					const payload = row.payload as StoredPayload;
					return {
						...(await eventRef(row)),
						updatedAt: Temporal.Instant.from(row.updatedAt),
						data: {
							...eventOf(payload, await zoneOf(row.context)),
							description: payload.description ?? null,
							url: payload.url ?? null,
							attendees: invited
								.filter((entry) => entry.sourceKey === row.sourceKey)
								.map(({ personId, address, name, reply }) => ({
									personId,
									address,
									name,
									reply,
								})),
						},
					};
				}),
			);
		},
		purge: {
			effect: "delete",
			async run(ids, { db }) {
				const rows = await db
					.select()
					.from(sourceEvent)
					.where(
						and(
							isNotNull(sourceEvent.createdBy),
							inArray(sourceEvent.sourceKey, [...ids]),
						),
					)
					.for("update");
				const over: string[] = [];
				for (const row of rows) {
					// An event that is still to come is in use: its attendees may answer, and it may change.
					const { at } = await eventRef(row);
					if (!endless(row) && Temporal.Instant.compare(at, now()) <= 0) {
						over.push(row.sourceKey);
					}
				}
				await db.delete(task).where(inArray(task.sourceKey, over));
				await db.delete(link).where(inArray(link.sourceKey, over));
				await db
					.delete(sourceEvent)
					.where(inArray(sourceEvent.sourceKey, over));
				return over;
			},
		},
		// Whom the event invites is about others.
		disclose: async ({ data }) => ({
			data: { ...data, attendees: [] },
			others: data.attendees.length,
			internal: 0,
		}),
		summarize: ({ data }, options) =>
			summarySection(data.title, [
				...placeRows(data, options),
				[m.export_url({}, options), data.url],
				[m.export_description({}, options), data.description],
			]),
	});

	const invitationRef = (row: typeof attendee.$inferSelect): DatasetRef => ({
		id: row.id,
		at: Temporal.Instant.from(row.createdAt),
		owners: { person: [row.personId!] },
	});
	const invitesPerson = and(
		isNotNull(attendee.personId),
		eq(attendee.removed, false),
	);
	datasets.register({
		name: "invitations",
		label: m.events_invited,
		owners: ["person"],
		schemaVersion: 2,
		schema: InvitationData,
		bulkExport: false,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(attendee)
				.where(
					and(
						invitesPerson,
						cursor === undefined ? undefined : gt(attendee.id, cursor),
						owner === undefined ? undefined : eq(attendee.personId, owner.id),
						olderThan === undefined
							? undefined
							: lt(
									attendee.createdAt,
									olderThan.toString({ smallestUnit: "millisecond" }),
								),
					),
				)
				.orderBy(asc(attendee.id))
				.limit(limit + 1);
			const refs = rows.slice(0, limit).map(invitationRef);
			return {
				refs,
				...(rows.length > limit ? { cursor: refs.at(-1)!.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select({
					...getTableColumns(attendee),
					payload: sourceEvent.payload,
					context: sourceEvent.context,
				})
				.from(attendee)
				.innerJoin(sourceEvent, eq(sourceEvent.sourceKey, attendee.sourceKey))
				.where(and(invitesPerson, inArray(attendee.id, [...ids])));
			return Promise.all(
				rows.map(async ({ payload, context, ...row }) => ({
					...invitationRef(row),
					data: {
						...eventOf(payload as StoredPayload, await zoneOf(context)),
						reply: row.reply,
						repliedAt: row.repliedAt,
					},
				})),
			);
		},
		// The person got all of this in their invitation.
		disclose: async ({ data }) => ({ data, others: 0, internal: 0 }),
		summarize: ({ data }, options) =>
			summarySection(data.title, [
				...placeRows(data, options),
				[
					m.export_reply({}, options),
					replyText(data.reply ?? undefined, options),
				],
			]),
	});
}
