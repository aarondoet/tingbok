/*
 * The plugin's datasets (`ctx.datasets`): `people` and `groups`. A record's age counts from when it was
 * archived, or from when it was created while it is not.
 */
import {
	type DatasetActor,
	type DatasetPage,
	type DatasetQuery,
	type DatasetRef,
	type Datasets,
	type DatasetSubject,
	type DatasetSummaryOptions,
	type PluginDb,
	summarySection,
} from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import {
	and,
	asc,
	eq,
	gt,
	inArray,
	isNull,
	lt,
	or,
	type SQL,
} from "drizzle-orm";
import * as v from "valibot";
import type { Fields, RegisteredField } from "./fields.ts";
import { m } from "./i18n.gen.js";
import {
	peopleGroup,
	peopleGroupMember,
	person,
	PERSON_KINDS,
} from "./schema.ts";

const PersonData = v.object({
	handle: v.nullable(v.string()),
	displayName: v.string(),
	kind: v.picklist(PERSON_KINDS),
	/** The account a member belongs to. */
	userId: v.nullable(v.string()),
	email: v.nullable(v.string()),
	locale: v.nullable(v.string()),
	note: v.nullable(v.string()),
	reminders: v.boolean(),
	/** The fields an admin edited by hand, which the account no longer changes. */
	detached: v.array(v.string()),
	/** The person this one was merged into. */
	mergedInto: v.nullable(v.string()),
	archivedAt: v.nullable(v.string()),
	forgottenAt: v.nullable(v.string()),
	/** The extra fields of plugins that are filled in, by their key (`<plugin>/<id>`). */
	fields: v.record(v.string(), v.string()),
	/** Null in a person export when it was someone else. */
	createdBy: v.nullable(v.string()),
});

const GroupData = v.object({
	handle: v.string(),
	displayName: v.string(),
	description: v.nullable(v.string()),
	reminders: v.boolean(),
	archivedAt: v.nullable(v.string()),
	/** Null in a person export when it was someone else. */
	createdBy: v.nullable(v.string()),
	members: v.array(
		v.object({
			personId: v.string(),
			role: v.nullable(v.string()),
			position: v.number(),
			weight: v.nullable(v.number()),
		}),
	),
});

type Aged = {
	id: string;
	createdAt: Temporal.Instant;
	archivedAt: Temporal.Instant | null;
};

const atOf = (row: Aged) => row.archivedAt ?? row.createdAt;
const text = (at: Temporal.Instant | null) => at?.toString() ?? null;

/** The conditions of a query on a table with these columns: after the cursor, and older than the instant. */
function rangeOf(
	table: typeof person | typeof peopleGroup,
	{ cursor, olderThan }: DatasetQuery,
): SQL | undefined {
	return and(
		cursor === undefined ? undefined : gt(table.id, cursor),
		olderThan === undefined
			? undefined
			: or(
					lt(table.archivedAt, olderThan),
					and(isNull(table.archivedAt), lt(table.createdAt, olderThan)),
				),
	);
}

/** The page of rows read with one more than the limit. */
function pageOf<Row extends { id: string }>(
	rows: Row[],
	limit: number,
	refOf: (row: Row) => DatasetRef,
): DatasetPage {
	const refs = rows.slice(0, limit).map(refOf);
	return rows.length > limit ? { refs, cursor: refs.at(-1)!.id } : { refs };
}

/** A forgotten person holds no personal data any more, so the record has no owner. */
const personRef = (
	row: Aged & { forgottenAt: Temporal.Instant | null },
): DatasetRef => ({
	id: row.id,
	at: atOf(row),
	owners: row.forgottenAt === null ? { person: [row.id] } : {},
});

/** The members of groups, in their order. */
async function membersOf(db: PluginDb, groupIds: string[]) {
	const rows = await db
		.select()
		.from(peopleGroupMember)
		.where(inArray(peopleGroupMember.groupId, groupIds))
		.orderBy(asc(peopleGroupMember.position), asc(peopleGroupMember.personId));
	return (groupId: string) => rows.filter((row) => row.groupId === groupId);
}

/** Who created a record, as its subject may see it: only themselves. `system` names nobody. */
function createdByFor(createdBy: string | null, subject: DatasetSubject) {
	const hidden =
		createdBy !== null &&
		createdBy !== "system" &&
		!subject.user?.includes(createdBy);
	return { createdBy: hidden ? null : createdBy, others: Number(hidden) };
}

const KIND_NAMES = {
	member: m.kind_member,
	guest: m.kind_guest,
	contact: m.kind_contact,
} as const;

/** What the datasets need of the plugin's service. */
export type DatasetPorts = {
	/** Forgets the people of these ids that may be forgotten without asking; answers those it changed. */
	forgetUnused(
		tx: PluginDb,
		ids: readonly string[],
		actor: DatasetActor,
	): Promise<string[]>;
	fields: Pick<Fields, "list" | "valuesOf">;
};

/** A value as the summary shows it: a choice by its name. */
const shownValue = (
	field: RegisteredField,
	value: string,
	options: DatasetSummaryOptions,
) =>
	field.options?.find((option) => option.value === value)?.label({}, options) ??
	value;

export function registerDatasets(
	datasets: Datasets,
	ports: DatasetPorts,
): void {
	datasets.register({
		name: "people",
		label: m.dataset_people,
		owners: ["person"],
		schemaVersion: 2,
		schema: PersonData,
		title: (record) => record.data.displayName,
		async disclose({ data }, { subject }) {
			const { createdBy, others } = createdByFor(data.createdBy, subject);
			return { data: { ...data, createdBy }, others, internal: 0 };
		},
		summarize({ id, data }, options) {
			return summarySection(m.person_card({ id }, options), [
				[m.field_display_name({}, options), data.displayName],
				[m.field_handle({}, options), data.handle],
				[m.field_kind({}, options), KIND_NAMES[data.kind]({}, options)],
				[m.field_email({}, options), data.email],
				[m.field_locale({}, options), data.locale],
				[m.field_note({}, options), data.note],
				[
					m.column_status({}, options),
					data.archivedAt === null ? null : m.status_archived({}, options),
				],
				...ports.fields.list().map((field) => {
					const value = data.fields[field.key];
					return [
						field.label({}, options),
						value === undefined ? null : shownValue(field, value, options),
					] as const;
				}),
			]);
		},
		purge: {
			effect: "forget",
			run: (ids, { db, actor }) => ports.forgetUnused(db, ids, actor),
		},
		async list(query, { db }) {
			const rows = await db
				.select()
				.from(person)
				.where(
					and(
						rangeOf(person, query),
						query.owner === undefined
							? undefined
							: and(eq(person.id, query.owner.id), isNull(person.forgottenAt)),
					),
				)
				.orderBy(asc(person.id))
				.limit(query.limit + 1);
			return pageOf(rows, query.limit, personRef);
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(person)
				.where(inArray(person.id, [...ids]));
			const values = await ports.fields.valuesOf(rows.map((row) => row.id));
			return rows.map((row) => ({
				...personRef(row),
				createdAt: row.createdAt,
				data: {
					handle: row.handle,
					displayName: row.displayName,
					kind: row.kind,
					userId: row.userId,
					email: row.email,
					locale: row.locale,
					note: row.note,
					reminders: row.reminders,
					detached: row.detached,
					mergedInto: row.mergedInto,
					archivedAt: text(row.archivedAt),
					forgottenAt: text(row.forgottenAt),
					fields: { ...values.get(row.id) },
					createdBy: row.createdBy,
				},
			}));
		},
	});
	datasets.register({
		name: "groups",
		label: m.dataset_groups,
		// A group belongs to each of its members.
		owners: ["person"],
		schemaVersion: 1,
		schema: GroupData,
		async disclose({ data }, { subject }) {
			const { createdBy, others } = createdByFor(data.createdBy, subject);
			const members = data.members.filter(({ personId }) =>
				subject.person?.includes(personId),
			);
			return {
				data: { ...data, createdBy, members },
				others: others + data.members.length - members.length,
				internal: 0,
			};
		},
		summarize({ data }, options) {
			return summarySection(
				m.group_label({ name: data.displayName }, options),
				[
					[m.group_field_handle({}, options), data.handle],
					[m.group_field_description({}, options), data.description],
					...data.members.flatMap(
						({ role, weight }) =>
							[
								[m.export_role({}, options), role],
								[m.export_weight({}, options), weight],
							] as const,
					),
				],
			);
		},
		async list(query, { db }) {
			const rows = await db
				.select()
				.from(peopleGroup)
				.where(
					and(
						rangeOf(peopleGroup, query),
						query.owner === undefined
							? undefined
							: inArray(
									peopleGroup.id,
									db
										.select({ id: peopleGroupMember.groupId })
										.from(peopleGroupMember)
										.where(eq(peopleGroupMember.personId, query.owner.id)),
								),
					),
				)
				.orderBy(asc(peopleGroup.id))
				.limit(query.limit + 1);
			const members = await membersOf(
				db,
				rows.map((row) => row.id),
			);
			return pageOf(rows, query.limit, (row) => ({
				id: row.id,
				at: atOf(row),
				owners: { person: members(row.id).map((member) => member.personId) },
			}));
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(peopleGroup)
				.where(inArray(peopleGroup.id, [...ids]));
			const members = await membersOf(db, [...ids]);
			return rows.map((row) => {
				const listed = members(row.id);
				return {
					id: row.id,
					at: atOf(row),
					owners: { person: listed.map((member) => member.personId) },
					createdAt: row.createdAt,
					data: {
						handle: row.handle,
						displayName: row.displayName,
						description: row.description,
						reminders: row.reminders,
						archivedAt: text(row.archivedAt),
						createdBy: row.createdBy,
						members: listed.map(({ personId, role, position, weight }) => ({
							personId,
							role,
							position,
							weight,
						})),
					},
				};
			});
		},
	});
}
