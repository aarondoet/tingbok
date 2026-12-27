/*
 * The plugin's dataset (`ctx.datasets`): `motions`, a projection of the protocol texts. It stays out of the
 * instance export, which holds the texts, and cannot be purged: a motion follows its protocols. A motion belongs to
 * the people its occurrences name as proposers, now or earlier, and its age counts from the day it was raised.
 */
import {
	type DatasetRef,
	type Datasets,
	type PluginDb,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, exists, gt, inArray, or } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import type { MotionStatus } from "./block.ts";
import { STATUS_NAMES } from "./labels.ts";
import type { MotionState } from "./model.ts";
import { motion, motionOccurrence } from "./schema.ts";

/** What the dataset needs of the plugin's context. */
export type DatasetPorts = {
	/** The person a handle stands for now; undefined for a plain name and without the people plugin. */
	personOf(handle: string): Promise<string | undefined>;
	timeZone(): Promise<string>;
	/** What whoever exports may see of a motion, and whether some occurrence is hidden; undefined when they see none. */
	seenBy(
		db: PluginDb,
		motionId: string,
	): Promise<{ state: MotionState; partly: boolean } | undefined>;
};

const MotionData = v.object({
	typeId: v.string(),
	originProtocolId: v.string(),
	createdOn: v.string(),
	/** Null while it is undecided. */
	status: v.nullable(v.string()),
	rationale: v.nullable(v.string()),
	category: v.nullable(v.string()),
	/** Handles or names, as written; a name alone names no person of the registry. */
	proposers: v.array(v.string()),
	tags: v.array(v.string()),
	/** Null in a person export when the exporting user may not read the motion. */
	body: v.nullable(v.string()),
});

type Row = typeof motion.$inferSelect;

export function registerDatasets(
	datasets: Datasets,
	ports: DatasetPorts,
): void {
	/** The references of motions, with their protocols and people. */
	async function refsOf(db: PluginDb, rows: Row[]): Promise<DatasetRef[]> {
		const zone = await ports.timeZone();
		const occurrences = await db
			.select({
				motionId: motionOccurrence.motionId,
				protocolId: motionOccurrence.protocolId,
				proposers: motionOccurrence.proposers,
			})
			.from(motionOccurrence)
			.where(
				inArray(
					motionOccurrence.motionId,
					rows.map((row) => row.id),
				),
			);
		const people = new Map<string, string | undefined>();
		const refs: DatasetRef[] = [];
		for (const row of rows) {
			const own = occurrences.filter((entry) => entry.motionId === row.id);
			const persons = new Set<string>();
			for (const handle of new Set([
				...row.proposers,
				...own.flatMap((entry) => entry.proposers ?? []),
			])) {
				if (!people.has(handle))
					people.set(handle, await ports.personOf(handle));
				const person = people.get(handle);
				if (person !== undefined) persons.add(person);
			}
			refs.push({
				id: row.id,
				at: Temporal.PlainDate.from(row.createdOn.slice(0, 10))
					.toZonedDateTime(zone)
					.toInstant(),
				owners: {
					protocol: [
						...new Set([
							row.originProtocolId,
							...own.map((entry) => entry.protocolId),
						]),
					],
					meetingType: [row.typeId],
					person: [...persons],
				},
			});
		}
		return refs;
	}

	datasets.register({
		name: "motions",
		label: m.dataset_motions,
		owners: ["person", "protocol", "meetingType"],
		schemaVersion: 2,
		schema: MotionData,
		bulkExport: false,
		// The exporting user gets what the motion's page shows them, and of its proposers only the person.
		async disclose({ id, data }, { db, subject }) {
			const seen = await ports.seenBy(db, id);
			if (seen === undefined) {
				return {
					data: {
						...data,
						status: null,
						rationale: null,
						category: null,
						proposers: [],
						tags: [],
						body: null,
					},
					others: 0,
					internal: 1,
				};
			}
			const { state, partly } = seen;
			const own: string[] = [];
			for (const name of state.proposers) {
				const person = await ports.personOf(name);
				if (person !== undefined && subject.person?.includes(person)) {
					own.push(name);
				}
			}
			return {
				data: {
					...data,
					status: state.status ?? null,
					rationale: state.rationale ?? null,
					category: partly ? (state.category ?? null) : data.category,
					proposers: own,
					tags: state.tags,
					body: state.body,
				},
				others: state.proposers.length - own.length,
				internal: Number(partly),
			};
		},
		summarize({ id, data }, options) {
			return summarySection(
				m.export_motion(
					{ id, date: Temporal.PlainDate.from(data.createdOn.slice(0, 10)) },
					options,
				),
				[
					[
						m.export_text({}, options),
						data.body ?? m.export_withheld({}, options),
					],
					[
						m.status_label({}, options),
						data.status !== null
							? STATUS_NAMES[data.status as MotionStatus]({}, options)
							: data.body !== null
								? m.status_undecided({}, options)
								: null,
					],
					[m.rationale_label({}, options), data.rationale],
					[m.filter_category({}, options), data.category],
					[m.search_facet_tags({}, options), data.tags.join(", ")],
					[m.export_protocol({}, options), data.originProtocolId],
				],
			);
		},
		// People are found through their handles and the age is a wall-clock day, so both are compared here: a page
		// may answer fewer references than asked for, with a cursor.
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(motion)
				.where(
					and(
						cursor === undefined ? undefined : gt(motion.id, cursor),
						owner?.kind === "meetingType"
							? eq(motion.typeId, owner.id)
							: undefined,
						owner?.kind === "protocol"
							? or(
									eq(motion.originProtocolId, owner.id),
									exists(
										db
											.select({ id: motionOccurrence.motionId })
											.from(motionOccurrence)
											.where(
												and(
													eq(motionOccurrence.motionId, motion.id),
													eq(motionOccurrence.protocolId, owner.id),
												),
											),
									),
								)
							: undefined,
					),
				)
				.orderBy(asc(motion.id))
				.limit(limit + 1);
			const refs = await refsOf(db, rows.slice(0, limit));
			return {
				refs: refs.filter(
					(ref) =>
						(owner?.kind !== "person" ||
							ref.owners.person!.includes(owner.id)) &&
						(olderThan === undefined ||
							Temporal.Instant.compare(ref.at, olderThan) < 0),
				),
				...(rows.length > limit ? { cursor: rows[limit - 1]!.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(motion)
				.where(inArray(motion.id, [...ids]));
			const refs = await refsOf(db, rows);
			return rows.map((row, index) => ({
				...refs[index]!,
				data: {
					typeId: row.typeId,
					originProtocolId: row.originProtocolId,
					createdOn: row.createdOn,
					status: row.status,
					rationale: row.rationale,
					category: row.effectiveCategory,
					proposers: row.proposers,
					tags: row.tags,
					body: row.body,
				},
			}));
		},
	});
}
