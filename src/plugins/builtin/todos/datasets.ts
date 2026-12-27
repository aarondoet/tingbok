/*
 * The plugin's datasets (`ctx.datasets`). `todos` is a projection of the protocol texts: it stays out of the
 * instance export, which holds the texts, and cannot be purged, because a todo follows its protocols. A todo
 * belongs to the people it names, now or earlier, and its age counts from the day it was raised. `changes` holds
 * what was changed outside of the protocols, which no text says: it is exported, and a change belongs to the
 * account that made it. It cannot be purged either: the todo would go back to an earlier state.
 */
import {
	type DatasetRef,
	type Datasets,
	type PluginDb,
	type ServerContext,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, exists, gt, inArray, lt, or } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import type { TodoStatus } from "./block.ts";
import { STATUS_NAMES } from "./mails.ts";
import { instantText } from "./model.ts";
import { visibleTodos } from "./query.ts";
import { todo, todoChange, todoOccurrence } from "./schema.ts";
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

const ChangeData = v.object({
	todoId: v.string(),
	/** The protocol the todo last occurred in then; who may read it may read the change. */
	protocolId: v.string(),
	/** `internal` when only readers of the internal version may read the change. */
	access: v.string(),
	/** The account that made it; null for an API key and for a plugin on its own. */
	userId: v.nullable(v.string()),
	/** The plugin that made it, when it was not made on the pages of the todos. */
	pluginId: v.nullable(v.string()),
	/** The fields it set; null emptied one. Empty in a person export when the exporting user may not read them. */
	values: v.object({
		status: v.optional(v.string()),
		assignees: v.optional(v.array(v.string())),
		tags: v.optional(v.array(v.string())),
		start: v.optional(v.nullable(v.string())),
		due: v.optional(v.nullable(v.string())),
		since: v.optional(v.nullable(v.string())),
		waiting: v.optional(v.nullable(v.string())),
	}),
});

type Row = typeof todo.$inferSelect;

export function registerDatasets(
	datasets: Datasets,
	ports: DatasetPorts,
): void {
	/** The handles among `handles` that name the subject of a person export. */
	async function ownHandles(
		handles: readonly string[],
		persons: readonly string[] | undefined,
	): Promise<string[]> {
		const own: string[] = [];
		for (const handle of handles) {
			const person = await ports.personOf(handle);
			if (person !== undefined && persons?.includes(person)) own.push(handle);
		}
		return own;
	}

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
		const changes = await db
			.select({ todoId: todoChange.todoId, values: todoChange.values })
			.from(todoChange)
			.where(
				inArray(
					todoChange.todoId,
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
				...changes
					.filter((entry) => entry.todoId === row.id)
					.flatMap((entry) => entry.values.assignees ?? []),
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
		async disclose({ id, data }, { db, subject }) {
			const [seen] = await visibleTodos(
				ports.access,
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
			const { state, occurrences, changes } = seen.view;
			const own = await ownHandles(state.assignees, subject.person);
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
				internal: Number(
					occurrences.length < seen.stored.occurrences.length ||
						changes.length < seen.stored.changes.length,
				),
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

	const changeRef = ({
		change,
		typeId,
	}: {
		change: typeof todoChange.$inferSelect;
		typeId: string | null;
	}): DatasetRef => ({
		id: change.id,
		at: Temporal.Instant.from(change.at),
		owners: {
			user: change.userId === null ? [] : [change.userId],
			protocol: [change.protocolId],
			// A change outlives its todo for a while.
			meetingType: typeId === null ? [] : [typeId],
		},
	});
	const changeRows = (db: PluginDb) =>
		db
			.select({ change: todoChange, typeId: todo.typeId })
			.from(todoChange)
			.leftJoin(todo, eq(todo.id, todoChange.todoId));
	datasets.register({
		name: "changes",
		label: m.dataset_changes,
		owners: ["user", "protocol", "meetingType"],
		schemaVersion: 1,
		schema: ChangeData,
		async disclose({ id, data }, { db, subject }) {
			const [seen] = await visibleTodos(
				ports.access,
				(await load(db, [data.todoId])).values(),
			);
			if (!seen?.view.changes.some((change) => change.id === id)) {
				return { data: { ...data, values: {} }, others: 0, internal: 1 };
			}
			const { assignees } = data.values;
			if (assignees === undefined) return { data, others: 0, internal: 0 };
			const own = await ownHandles(assignees, subject.person);
			return {
				data: { ...data, values: { ...data.values, assignees: own } },
				others: assignees.length - own.length,
				internal: 0,
			};
		},
		title: ({ data }) => data.todoId,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const column = {
				user: todoChange.userId,
				protocol: todoChange.protocolId,
				meetingType: todo.typeId,
			};
			const rows = await changeRows(db)
				.where(
					and(
						cursor === undefined ? undefined : gt(todoChange.id, cursor),
						owner === undefined
							? undefined
							: eq(column[owner.kind as keyof typeof column], owner.id),
						olderThan === undefined
							? undefined
							: lt(
									todoChange.at,
									// The column holds milliseconds.
									instantText(
										olderThan.round({
											smallestUnit: "millisecond",
											roundingMode: "ceil",
										}),
									),
								),
					),
				)
				.orderBy(asc(todoChange.id))
				.limit(limit + 1);
			return {
				refs: rows.slice(0, limit).map(changeRef),
				...(rows.length > limit ? { cursor: rows[limit - 1]!.change.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await changeRows(db).where(inArray(todoChange.id, [...ids]));
			return rows.map((row) => {
				const { todoId, protocolId, access, userId, pluginId, values } =
					row.change;
				return {
					...changeRef(row),
					data: { todoId, protocolId, access, userId, pluginId, values },
				};
			});
		},
	});
}
