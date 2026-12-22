/*
 * The projection of `builtin:todos`: a protocol's occurrences, references and the todos they add up to, kept in
 * the plugin's own tables. Every change of one protocol is one transaction under one advisory lock, so two
 * instances that reconcile at once never mix their rows, and it reports what changed for the events.
 */
import type { AgendaEntry, PluginDb } from "@tingbok/plugin-sdk";
import { asc, eq, inArray, sql } from "drizzle-orm";
import type { TodoStatus } from "./block.ts";
import {
	occurrencesOf,
	type ProtocolTodos,
	stateOf,
	type TodoValues,
} from "./model.ts";
import {
	todo,
	TODO_SEQUENCE,
	todoAppearance,
	todoIssued,
	todoOccurrence,
	todoProtocol,
	todoReminderLog,
} from "./schema.ts";
import { comparePlaces, type StoredOccurrence } from "./view.ts";

export type TodoRow = typeof todo.$inferSelect;
export type ProtocolRow = typeof todoProtocol.$inferSelect;
export type AppearanceRow = typeof todoAppearance.$inferSelect;

/** A stored occurrence with the facts of its protocol. */
export interface OccurrenceRow extends StoredOccurrence {
	todoId: string;
	remind?: string;
	typeId: string;
	draft: boolean;
}

/** An appearance with the facts of its protocol. */
export interface AppearanceEntry extends AppearanceRow {
	startsAt: string;
	typeId: string;
	draft: boolean;
}

/** Everything stored about one todo. */
export interface Stored {
	todo: TodoRow;
	occurrences: OccurrenceRow[];
	appearances: AppearanceEntry[];
}

/** What one change did to the todos. */
export interface Changes {
	created: string[];
	deleted: string[];
	status: { todoId: string; from: TodoStatus; to: TodoStatus }[];
	assigned: { todoId: string; added: string[]; removed: string[] }[];
	/** Every todo whose projection differs, created and deleted ones included. */
	changed: string[];
}

/** Emits the events of a change, in its transaction. */
export type EmitChanges = (tx: PluginDb, changes: Changes) => Promise<void>;

/** One lock for the whole projection: reconciles are rare, and a todo's state spans protocols. */
async function lock(tx: PluginDb): Promise<void> {
	// raw-sql: an advisory lock of the transaction, which the query builder cannot take.
	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtext('builtin:todos/projection'))`,
	);
}

/** The next todo ID, recorded so that the lint knows it before the projection holds it. */
export async function issueId(
	db: PluginDb,
	protocolId: string,
): Promise<string> {
	// raw-sql: `nextval` of the plugin's own sequence; the query builder has no sequence call.
	const rows = (await db.execute(
		sql`SELECT nextval(${TODO_SEQUENCE}::regclass) AS n`,
	)) as unknown as { n: string }[];
	const id = `T-${Number(rows[0]!.n)}`;
	await db.insert(todoIssued).values({ id, protocolId });
	return id;
}

/** The IDs the plugin has issued: the only IDs a text may refer to. */
export async function issuedIds(db: PluginDb): Promise<Set<string>> {
	const rows = await db.select({ id: todoIssued.id }).from(todoIssued);
	return new Set(rows.map((row) => row.id));
}

/** Every ID given out or projected. */
export async function knownIds(db: PluginDb): Promise<string[]> {
	const issued = await db.select({ id: todoIssued.id }).from(todoIssued);
	const todos = await db.select({ id: todo.id }).from(todo);
	return [...new Set([...issued, ...todos].map((row) => row.id))];
}

const optional = <T>(value: T | null): T | undefined => value ?? undefined;

/** The values an occurrence row writes. */
function valuesOf(row: typeof todoOccurrence.$inferSelect): TodoValues {
	const entries = Object.entries({
		status: row.status,
		start: row.start,
		due: row.due,
		since: row.since,
		assignees: row.assignees,
		waiting: row.waiting,
		tags: row.tags,
		body: row.body,
	}).filter(([, value]) => value !== null);
	return Object.fromEntries(entries) as TodoValues;
}

/** The todos with the given IDs and everything about them; all todos without IDs. */
export async function load(
	db: PluginDb,
	ids?: readonly string[],
): Promise<Map<string, Stored>> {
	if (ids?.length === 0) return new Map();
	const todos = await db
		.select()
		.from(todo)
		.where(ids === undefined ? undefined : inArray(todo.id, [...ids]))
		.orderBy(asc(todo.id));
	const found = todos.map((row) => row.id);
	if (found.length === 0) return new Map();
	const occurrences = await db
		.select()
		.from(todoOccurrence)
		.innerJoin(
			todoProtocol,
			eq(todoProtocol.protocolId, todoOccurrence.protocolId),
		)
		.where(inArray(todoOccurrence.todoId, found));
	const appearances = await db
		.select()
		.from(todoAppearance)
		.innerJoin(
			todoProtocol,
			eq(todoProtocol.protocolId, todoAppearance.protocolId),
		)
		.where(inArray(todoAppearance.todoId, found));
	const result = new Map<string, Stored>(
		todos.map((row) => [
			row.id,
			{ todo: row, occurrences: [], appearances: [] },
		]),
	);
	for (const { todo_occurrence: row, todo_protocol: protocol } of occurrences) {
		const remind = optional(row.remind);
		result.get(row.todoId)!.occurrences.push({
			todoId: row.todoId,
			protocolId: row.protocolId,
			position: row.position,
			access: row.access,
			startsAt: protocol.startsAt,
			typeId: protocol.typeId,
			draft: protocol.draft,
			values: valuesOf(row),
			...(remind === undefined ? {} : { remind }),
		});
	}
	for (const { todo_appearance: row, todo_protocol: protocol } of appearances) {
		result.get(row.todoId)!.appearances.push({
			...row,
			startsAt: protocol.startsAt,
			typeId: protocol.typeId,
			draft: protocol.draft,
		});
	}
	for (const stored of result.values()) {
		stored.occurrences.sort(comparePlaces);
		stored.appearances.sort(comparePlaces);
	}
	return result;
}

/** The IDs of the todos a protocol holds or references. */
async function idsOf(tx: PluginDb, protocolId: string): Promise<string[]> {
	const rows = await tx
		.select({ id: todoAppearance.todoId })
		.from(todoAppearance)
		.where(eq(todoAppearance.protocolId, protocolId));
	return rows.map((row) => row.id);
}

/**
 * Writes a todo's row from its occurrences. A todo without any occurrence is deleted, with its appearances and
 * reminder log. Its owning type never changes; its origin is its earliest remaining occurrence.
 */
async function recompute(tx: PluginDb, id: string): Promise<void> {
	const rows = await tx
		.select()
		.from(todoOccurrence)
		.innerJoin(
			todoProtocol,
			eq(todoProtocol.protocolId, todoOccurrence.protocolId),
		)
		.where(eq(todoOccurrence.todoId, id));
	const occurrences = rows
		.map(({ todo_occurrence: row, todo_protocol: protocol }) => ({
			protocolId: row.protocolId,
			position: row.position,
			access: row.access,
			startsAt: protocol.startsAt,
			typeId: protocol.typeId,
			draft: protocol.draft,
			values: valuesOf(row),
		}))
		.sort(comparePlaces);
	const first = occurrences[0];
	if (first === undefined) {
		await tx.delete(todo).where(eq(todo.id, id));
		await tx.delete(todoAppearance).where(eq(todoAppearance.todoId, id));
		await tx.delete(todoReminderLog).where(eq(todoReminderLog.todoId, id));
		return;
	}
	const state = stateOf(occurrences.map((occurrence) => occurrence.values));
	const current = {
		originProtocolId: first.protocolId,
		createdOn: first.startsAt.slice(0, 10),
		draft: first.draft,
		status: state.status,
		start: state.start ?? null,
		due: state.due ?? null,
		since: state.since ?? null,
		assignees: state.assignees,
		waiting: state.waiting ?? null,
		tags: state.tags,
		body: state.body,
		access: occurrences.at(-1)!.access,
	};
	await tx
		.insert(todo)
		.values({ id, typeId: first.typeId, ...current })
		.onConflictDoUpdate({ target: todo.id, set: current });
}

/** A todo's projection as one text, to tell whether it changed. */
const fingerprint = (stored: Stored | undefined) =>
	stored === undefined ? "" : JSON.stringify(stored);

/** The differences between two states of the named todos. */
function changesOf(
	ids: readonly string[],
	before: ReadonlyMap<string, Stored>,
	after: ReadonlyMap<string, Stored>,
): Changes {
	const changes: Changes = {
		created: [],
		deleted: [],
		status: [],
		assigned: [],
		changed: [],
	};
	for (const id of ids) {
		const old = before.get(id);
		const now = after.get(id);
		if (fingerprint(old) === fingerprint(now)) continue;
		changes.changed.push(id);
		if (old === undefined) changes.created.push(id);
		if (now === undefined) {
			changes.deleted.push(id);
			continue;
		}
		if (old !== undefined && old.todo.status !== now.todo.status) {
			changes.status.push({
				todoId: id,
				from: old.todo.status as TodoStatus,
				to: now.todo.status as TodoStatus,
			});
		}
		const was = old?.todo.assignees ?? [];
		const added = now.todo.assignees.filter((name) => !was.includes(name));
		const removed = was.filter((name) => !now.todo.assignees.includes(name));
		if (added.length > 0 || removed.length > 0) {
			changes.assigned.push({ todoId: id, added, removed });
		}
	}
	return changes;
}

/**
 * Runs a change of one protocol's rows, recomputes the todos it touches and emits what differs, all in one
 * transaction. `incoming` names the todos the change may bring in.
 */
async function project(
	db: PluginDb,
	protocolId: string,
	incoming: readonly string[],
	mutate: (tx: PluginDb) => Promise<void>,
	emit: EmitChanges,
): Promise<Changes> {
	return db.transaction(async (tx) => {
		await lock(tx);
		const ids = [...new Set([...(await idsOf(tx, protocolId)), ...incoming])];
		const before = await load(tx, ids);
		await mutate(tx);
		for (const id of ids) await recompute(tx, id);
		const changes = changesOf(ids, before, await load(tx, ids));
		if (changes.changed.length > 0) await emit(tx, changes);
		return changes;
	});
}

/** What a protocol's compile projects. */
export interface Reconcile {
	protocol: ProtocolRow;
	todos: ProtocolTodos;
	agenda: readonly AgendaEntry[];
}

/** The one-off reminders of a protocol: the todos that have one, and those that lost theirs. */
export interface Reminders {
	set: { todoId: string; remind: string }[];
	removed: string[];
}

/**
 * Replaces a protocol's occurrences and references with those of its text. Returns what changed and the one-off
 * reminders the protocol asks for now.
 */
export async function reconcile(
	db: PluginDb,
	input: Reconcile,
	emit: EmitChanges,
): Promise<{ changes: Changes; reminders: Reminders }> {
	const { protocol, todos, agenda } = input;
	const { protocolId } = protocol;
	const reminders: Reminders = { set: [], removed: [] };
	const incoming = todos.appearances.map((entry) => entry.todoId);
	const changes = await project(
		db,
		protocolId,
		incoming,
		async (tx) => {
			const reminded = await tx
				.select({ id: todoOccurrence.todoId, remind: todoOccurrence.remind })
				.from(todoOccurrence)
				.where(eq(todoOccurrence.protocolId, protocolId));
			await tx
				.delete(todoOccurrence)
				.where(eq(todoOccurrence.protocolId, protocolId));
			await tx
				.delete(todoAppearance)
				.where(eq(todoAppearance.protocolId, protocolId));
			await tx
				.insert(todoProtocol)
				.values(protocol)
				.onConflictDoUpdate({ target: todoProtocol.protocolId, set: protocol });
			if (todos.appearances.length > 0) {
				await tx.insert(todoAppearance).values(
					todos.appearances.map((entry) => ({
						protocolId,
						position: entry.position,
						todoId: entry.todoId,
						kind: entry.kind,
						agendaAnchor: agenda[entry.agendaIndex]?.anchor ?? null,
						agendaTitle: agenda[entry.agendaIndex]?.title ?? null,
						access: entry.access,
					})),
				);
			}
			const occurrences = occurrencesOf(todos);
			if (occurrences.length > 0) {
				await tx.insert(todoOccurrence).values(
					occurrences.map((entry) => ({
						protocolId,
						position: entry.position,
						todoId: entry.todoId,
						access: entry.access,
						...entry.values,
						remind: entry.remind ?? null,
					})),
				);
			}
			// A todo that occurs twice reminds by its last occurrence that asks.
			const wanted = new Map(
				occurrences.flatMap((entry) =>
					entry.remind === undefined
						? []
						: [[entry.todoId, entry.remind] as const],
				),
			);
			reminders.set = [...wanted].map(([todoId, remind]) => ({
				todoId,
				remind,
			}));
			reminders.removed = [
				...new Set(
					reminded
						.filter((row) => row.remind !== null && !wanted.has(row.id))
						.map((row) => row.id),
				),
			];
		},
		emit,
	);
	return { changes, reminders };
}

/** Removes a protocol from the projection, as a compile of an empty text does, and forgets the protocol. */
export async function removeProtocol(
	db: PluginDb,
	protocolId: string,
	emit: EmitChanges,
): Promise<{ changes: Changes; reminders: Reminders }> {
	const reminders: Reminders = { set: [], removed: [] };
	const changes = await project(
		db,
		protocolId,
		[],
		async (tx) => {
			const reminded = await tx
				.delete(todoOccurrence)
				.where(eq(todoOccurrence.protocolId, protocolId))
				.returning();
			reminders.removed = reminded
				.filter((row) => row.remind !== null)
				.map((row) => row.todoId);
			await tx
				.delete(todoAppearance)
				.where(eq(todoAppearance.protocolId, protocolId));
			await tx
				.delete(todoProtocol)
				.where(eq(todoProtocol.protocolId, protocolId));
		},
		emit,
	);
	return { changes, reminders };
}

/** Changes what the projection knows of a protocol (its status, date or type), if it holds it. */
export async function updateProtocol(
	db: PluginDb,
	protocolId: string,
	patch: Partial<Omit<ProtocolRow, "protocolId">>,
	emit: EmitChanges,
): Promise<Changes> {
	return project(
		db,
		protocolId,
		[],
		async (tx) => {
			await tx
				.update(todoProtocol)
				.set(patch)
				.where(eq(todoProtocol.protocolId, protocolId));
		},
		emit,
	);
}
