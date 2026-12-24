/*
 * The plugin's dataset (`ctx.datasets`): `todos`, a projection of the protocol texts. It stays out of the
 * instance export, which holds the texts, and cannot be purged: a todo follows its protocols. A todo belongs to
 * the people its occurrences name, now or earlier, and its age counts from the day it was raised.
 */
import {
	type DatasetRef,
	type Datasets,
	type PluginDb,
	type ServerContext,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, exists, gt, inArray, or } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import type { TodoStatus } from "./block.ts";
import { STATUS_NAMES } from "./mails.ts";
import { visibleTodos } from "./query.ts";
import { todo, todoOccurrence } from "./schema.ts";
import { load } from "./service.ts";

/** What the dataset needs of the plugin's context. */
export type DatasetPorts = {
	/** The person a handle stands for now; undefined for a group, an unknown handle and without the people plugin. */
	personOf(handle: string): Promise<string | undefined>;
	timeZone(): Promise<string>;
	access: ServerContext["access"];
};

const TodoData = v.object({
	typeId: v.string(),
	originProtocolId: v.string(),
	createdOn: v.string(),
	/** Null in a person export when the exporting user may not read the todo. */
	status: v.nullable(v.string()),
	due: v.nullable(v.string()),
	/** Handles of people and people groups, as the latest occurrence has them. */
	assignees: v.array(v.string()),
	tags: v.array(v.string()),
	/** Null like the status. */
	body: v.nullable(v.string()),
	/** `internal` when the text may only be read by readers of the internal version. */
	access: v.string(),
});

type Row = typeof todo.$inferSelect;

export function registerDatasets(
	datasets: Datasets,
	ports: DatasetPorts,
): void {
	/** The references of todos, with their protocols and people. */
	async function refsOf(db: PluginDb, rows: Row[]): Promise<DatasetRef[]> {
		const zone = await ports.timeZone();
		const occurrences = await db
			.select({
				todoId: todoOccurrence.todoId,
				protocolId: todoOccurrence.protocolId,
				assignees: todoOccurrence.assignees,
			})
			.from(todoOccurrence)
			.where(
				inArray(
					todoOccurrence.todoId,
					rows.map((row) => row.id),
				),
			);
		const people = new Map<string, string | undefined>();
		const refs: DatasetRef[] = [];
		for (const row of rows) {
			const own = occurrences.filter((entry) => entry.todoId === row.id);
			const persons = new Set<string>();
			for (const handle of new Set([
				...row.assignees,
				...own.flatMap((entry) => entry.assignees ?? []),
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
		name: "todos",
		label: m.dataset_todos,
		owners: ["person", "protocol", "meetingType"],
		schemaVersion: 1,
		schema: TodoData,
		bulkExport: false,
		// The exporting user gets what the todo's page shows them, and of its assignees only the person.
		async disclose({ id, data }, { db, actor, subject }) {
			const [seen] = await visibleTodos(
				ports.access,
				actor,
				(await load(db, [id])).values(),
			);
			if (seen === undefined) {
				return {
					data: {
						...data,
						status: null,
						due: null,
						assignees: [],
						tags: [],
						body: null,
					},
					others: 0,
					internal: 1,
				};
			}
			const { state, occurrences } = seen.view;
			const own: string[] = [];
			for (const handle of state.assignees) {
				const person = await ports.personOf(handle);
				if (person !== undefined && subject.person?.includes(person)) {
					own.push(handle);
				}
			}
			return {
				data: {
					...data,
					status: state.status,
					due: state.due ?? null,
					assignees: own,
					tags: state.tags,
					body: state.body,
				},
				others: state.assignees.length - own.length,
				internal: Number(occurrences.length < seen.stored.occurrences.length),
			};
		},
		summarize({ id, data }, options) {
			const day = (value: string) =>
				Temporal.PlainDate.from(value.slice(0, 10));
			return summarySection(
				m.export_todo({ id, date: day(data.createdOn) }, options),
				[
					[
						m.export_text({}, options),
						data.body ?? m.export_withheld({}, options),
					],
					[
						m.filter_status({}, options),
						data.status === null
							? null
							: STATUS_NAMES[data.status as TodoStatus]({}, options),
					],
					[
						m.export_due({}, options),
						data.due === null
							? null
							: m.export_day({ date: day(data.due) }, options),
					],
					[m.export_tags({}, options), data.tags.join(", ")],
					[m.export_protocol({}, options), data.originProtocolId],
				],
			);
		},
		// People are found through their handles and the age is a wall-clock day, so both are compared here: a page
		// may answer fewer references than asked for, with a cursor.
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(todo)
				.where(
					and(
						cursor === undefined ? undefined : gt(todo.id, cursor),
						owner?.kind === "meetingType"
							? eq(todo.typeId, owner.id)
							: undefined,
						owner?.kind === "protocol"
							? or(
									eq(todo.originProtocolId, owner.id),
									exists(
										db
											.select({ id: todoOccurrence.todoId })
											.from(todoOccurrence)
											.where(
												and(
													eq(todoOccurrence.todoId, todo.id),
													eq(todoOccurrence.protocolId, owner.id),
												),
											),
									),
								)
							: undefined,
					),
				)
				.orderBy(asc(todo.id))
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
				.from(todo)
				.where(inArray(todo.id, [...ids]));
			const refs = await refsOf(db, rows);
			return rows.map((row, index) => ({
				...refs[index]!,
				data: {
					typeId: row.typeId,
					originProtocolId: row.originProtocolId,
					createdOn: row.createdOn,
					status: row.status,
					due: row.due,
					assignees: row.assignees,
					tags: row.tags,
					body: row.body,
					access: row.access,
				},
			}));
		},
	});
}
