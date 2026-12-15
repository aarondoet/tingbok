/*
 * The events other plugins register (`upsertEvent`, `removeEvent`) and the reconciliation that turns them into
 * calendar targets. One change runs in one transaction under a lock on its source key: the source row is
 * written, the targets (who receives the event, in which calendar) are recomputed, and one task per target that
 * must change is queued, with the outbox point that starts its push. An unchanged payload queues nothing.
 */
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type { PluginDb } from "@tingbok/plugin-sdk";
import { calendar, kindSetting, link, sourceEvent, task } from "./schema.ts";
import type { CalendarAudience, CalendarEventInput } from "./types.ts";
import { type WallClock, wallClockOf, wallClockText } from "./values.ts";

/** What the reconciliation needs from the host and the plugin's settings. */
export interface SourceEnv {
	now(): Temporal.Instant;
	/** The instance's base URL (its host names the UIDs). */
	baseUrl: string;
	users: {
		withGroups(groups: readonly string[]): Promise<string[]>;
		list(options: { after?: string; limit: number }): Promise<{ id: string }[]>;
	};
	/** The shared calendar that `sharedCalendar` events of a source go to: the one its meeting type names, if any. */
	sharedCalendarOf(context: unknown): Promise<string | undefined>;
	/** The registered default of a source kind (`<plugin>/<kind>`), or false when it is not registered. */
	kindDefault(kindKey: string): boolean;
	/** Records the task's outbox point in the transaction; its after handler starts the push. */
	queued(
		tx: PluginDb,
		target: { sourceKey: string; calendarId: string; version: number },
	): Promise<void>;
}

/** A source event row as the reconciliation reads it. */
export interface SourceRow {
	sourceKey: string;
	pluginId: string;
	kind: string;
	payload: unknown;
	audience: unknown;
	context: unknown;
	removed: boolean;
	updatedAt: string;
}

/** The fields of a source event as the calendar stores them. */
export interface StoredPayload {
	title: string;
	start: string;
	end?: string;
	allDay: boolean;
	description?: string;
	location?: string;
	url?: string;
	status: "confirmed" | "tentative" | "cancelled";
}

/** The identifier of a new row. */
export function newId(): string {
	return crypto.randomUUID();
}

/** The UID of an event in every calendar: its source key, at the instance's host (stable for the source). */
export function uidOf(sourceKey: string, baseUrl: string): string {
	return `${sourceKey}@${new URL(baseUrl).host}`;
}

/** A source key split into its plugin, kind and entity (`<plugin>/<kind>:<id>`). */
export function parseSourceKey(
	sourceKey: string,
	callerId: string,
): { pluginId: string; kind: string; kindKey: string } {
	const match = /^([^/]+)\/([a-z][a-z0-9_-]*):(.+)$/.exec(sourceKey);
	if (match === null) {
		throw new RangeError(`A source key is <plugin>/<kind>:<id>: ${sourceKey}`);
	}
	const [, pluginId, kind] = match as unknown as [string, string, string];
	if (pluginId !== callerId) {
		throw new RangeError(`A source key belongs to its plugin: ${sourceKey}`);
	}
	return { pluginId, kind, kindKey: `${pluginId}/${kind}` };
}

/** Deterministic JSON: object keys sorted, so equal values have equal text. */
export function stableStringify(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map((item) => stableStringify(item ?? null)).join(",")}]`;
	}
	if (value !== null && typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, item]) => item !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : 1));
		return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(",")}}`;
	}
	return JSON.stringify(value);
}

/** The SHA-256 of a text, in hex. */
export function hashOf(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Checks and normalises an audience (the arrays are sorted and without duplicates). */
export function normalizeAudience(
	audience: CalendarAudience,
): CalendarAudience {
	const unique = (values: readonly string[] | undefined) =>
		values === undefined ? undefined : [...new Set(values)].sort();
	const users = unique(audience.users);
	const groups = unique(audience.groups);
	return {
		...(users === undefined || users.length === 0 ? {} : { users }),
		...(groups === undefined || groups.length === 0 ? {} : { groups }),
		...(audience.everyone === true ? { everyone: true } : {}),
		...(audience.sharedCalendar === true ? { sharedCalendar: true } : {}),
	};
}

/** The stored form of an event: wall-clock text, and whether it is all day. */
export function payloadOf(input: CalendarEventInput): StoredPayload {
	const allDay = input.start instanceof Temporal.PlainDate;
	if (input.end !== undefined) {
		const endIsDate = input.end instanceof Temporal.PlainDate;
		if (endIsDate !== allDay) {
			throw new RangeError(
				"An event's start and end are both dates or both times",
			);
		}
		if (
			input.end instanceof Temporal.PlainDateTime &&
			Temporal.PlainDateTime.compare(
				input.end,
				input.start as Temporal.PlainDateTime,
			) < 0
		) {
			throw new RangeError("An event ends before it starts");
		}
	}
	return {
		title: input.title,
		start: wallClockText(input.start),
		...(input.end === undefined ? {} : { end: wallClockText(input.end) }),
		allDay,
		...(input.description ? { description: input.description } : {}),
		...(input.location ? { location: input.location } : {}),
		...(input.url ? { url: input.url } : {}),
		status: input.status ?? "confirmed",
	};
}

/** The wall-clock values of a stored payload. */
export function wallClocksOf(payload: StoredPayload): {
	start: WallClock;
	end?: WallClock;
} {
	const start = wallClockOf(payload.start);
	return {
		start,
		...(payload.end === undefined ? {} : { end: wallClockOf(payload.end) }),
	};
}

/** The users an audience names, expanded: the listed users, the group members and, with `everyone`, all accounts. */
export async function audienceUsers(
	env: Pick<SourceEnv, "users">,
	audience: CalendarAudience,
): Promise<Set<string>> {
	const users = new Set(audience.users ?? []);
	if (audience.groups !== undefined && audience.groups.length > 0) {
		for (const id of await env.users.withGroups(audience.groups)) users.add(id);
	}
	if (audience.everyone === true) {
		// Pages until an empty one, so a page size the server caps still reaches every user.
		let after: string | undefined;
		for (;;) {
			const page = await env.users.list({
				...(after === undefined ? {} : { after }),
				limit: 500,
			});
			if (page.length === 0) break;
			for (const user of page) users.add(user.id);
			after = page[page.length - 1]!.id;
		}
	}
	return users;
}

/** Takes the transaction's lock on one source key, so two changes of one event run one after the other. */
async function lockSource(tx: PluginDb, sourceKey: string): Promise<void> {
	// raw-sql: a transaction-scoped advisory lock keyed by the source key; Drizzle has no helper for pg_advisory_xact_lock.
	await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${sourceKey}))`);
}

/** The calendars an event is written to now: the users' choices (or their defaults), and the shared calendar. */
export async function targetsOf(
	tx: PluginDb,
	env: SourceEnv,
	row: SourceRow,
): Promise<Set<string>> {
	const wanted = new Set<string>();
	if (row.removed) return wanted;
	const audience = normalizeAudience(row.audience as CalendarAudience);
	const users = [...(await audienceUsers(env, audience))];
	const kindKey = `${row.pluginId}/${row.kind}`;
	const kindDefault = env.kindDefault(kindKey);
	if (users.length > 0) {
		const settings = await tx
			.select()
			.from(kindSetting)
			.where(
				and(
					eq(kindSetting.kindKey, kindKey),
					inArray(kindSetting.userId, users),
				),
			);
		const defaults = await tx
			.select()
			.from(calendar)
			.where(
				and(inArray(calendar.ownerId, users), eq(calendar.isDefault, true)),
			);
		const chosenIds = settings
			.map((setting) => setting.calendarId)
			.filter((id): id is string => id !== null);
		const chosen =
			chosenIds.length === 0
				? []
				: await tx
						.select()
						.from(calendar)
						.where(
							and(inArray(calendar.id, chosenIds), eq(calendar.push, true)),
						);
		const settingOf = new Map(
			settings.map((setting) => [setting.userId, setting]),
		);
		const defaultOf = new Map(
			defaults.map((row) => [row.ownerId as string, row.id]),
		);
		const pushable = new Set(chosen.map((row) => row.id));
		for (const userId of users) {
			const setting = settingOf.get(userId);
			if (!(setting ? setting.enabled : kindDefault)) continue;
			const target =
				setting?.calendarId && pushable.has(setting.calendarId)
					? setting.calendarId
					: defaultOf.get(userId);
			if (target !== undefined) wanted.add(target);
		}
	}
	if (audience.sharedCalendar === true) {
		const shared = await env.sharedCalendarOf(row.context);
		if (shared !== undefined) {
			const found = await tx
				.select({ id: calendar.id })
				.from(calendar)
				.where(and(eq(calendar.id, shared), eq(calendar.push, true)));
			if (found.length > 0) wanted.add(shared);
		}
	}
	return wanted;
}

/**
 * Queues the tasks of one source: a write for every target that should have the event, a removal for every
 * other target that still holds it (a cancelled one is already done). Each task gets the next version of its
 * target, so a job that runs for an older version never removes a newer task.
 */
async function reconcile(
	tx: PluginDb,
	env: SourceEnv,
	row: SourceRow,
	now: Temporal.Instant,
): Promise<void> {
	const wanted = await targetsOf(tx, env, row);
	const links = await tx
		.select()
		.from(link)
		.where(eq(link.sourceKey, row.sourceKey));
	const tasks = await tx
		.select()
		.from(task)
		.where(eq(task.sourceKey, row.sourceKey));
	const uid = uidOf(row.sourceKey, env.baseUrl);
	const stamp = now.toString();
	const queue = async (calendarId: string, kind: "put" | "delete") => {
		const version =
			(tasks.find((item) => item.calendarId === calendarId)?.version ?? 0) + 1;
		await tx
			.insert(task)
			.values({
				id: newId(),
				sourceKey: row.sourceKey,
				calendarId,
				kind,
				version,
				attempts: 0,
				createdAt: stamp,
				updatedAt: stamp,
			})
			.onConflictDoUpdate({
				target: [task.sourceKey, task.calendarId],
				set: { kind, version, attempts: 0, lastError: null, updatedAt: stamp },
			});
		await env.queued(tx, { sourceKey: row.sourceKey, calendarId, version });
	};
	for (const calendarId of wanted) {
		if (!links.some((item) => item.calendarId === calendarId)) {
			await tx
				.insert(link)
				.values({
					id: newId(),
					sourceKey: row.sourceKey,
					calendarId,
					uid,
					state: "synced",
					createdAt: stamp,
					updatedAt: stamp,
				})
				.onConflictDoNothing();
		}
		await queue(calendarId, "put");
	}
	for (const existing of links) {
		if (wanted.has(existing.calendarId)) continue;
		if (existing.state === "cancelled") continue;
		await queue(existing.calendarId, "delete");
	}
}

/** Reads the source row of a key inside a transaction (undefined when none exists). */
async function rowOf(
	tx: PluginDb,
	sourceKey: string,
): Promise<SourceRow | undefined> {
	const [found] = await tx
		.select()
		.from(sourceEvent)
		.where(eq(sourceEvent.sourceKey, sourceKey));
	return found === undefined ? undefined : toRow(found);
}

function toRow(found: typeof sourceEvent.$inferSelect): SourceRow {
	return {
		sourceKey: found.sourceKey,
		pluginId: found.pluginId,
		kind: found.kind,
		payload: found.payload,
		audience: found.audience,
		context: found.context,
		removed: found.removed,
		updatedAt: found.updatedAt,
	};
}

/**
 * Writes an event: stores the source row and reconciles its targets, in one transaction. An event whose
 * payload, audience and time zone context are unchanged (and which is not removed) changes nothing.
 */
export async function upsertSource(
	db: PluginDb,
	env: SourceEnv,
	input: CalendarEventInput,
	context: unknown,
	callerId: string,
	kindKnown: (kindKey: string) => boolean,
): Promise<void> {
	const { pluginId, kind, kindKey } = parseSourceKey(input.sourceKey, callerId);
	if (!kindKnown(kindKey)) {
		throw new RangeError(`The source kind ${kindKey} is not registered`);
	}
	const payload = payloadOf(input);
	const audience = normalizeAudience(input.audience);
	const contextValue = context ?? null;
	const payloadHash = hashOf(
		stableStringify({ payload, audience, context: contextValue }),
	);
	const now = env.now();
	await db.transaction(async (tx) => {
		await lockSource(tx, input.sourceKey);
		const current = await rowOf(tx, input.sourceKey);
		if (current !== undefined && !current.removed) {
			const [existing] = await tx
				.select({ hash: sourceEvent.payloadHash })
				.from(sourceEvent)
				.where(eq(sourceEvent.sourceKey, input.sourceKey));
			if (existing?.hash === payloadHash) return;
		}
		const stamp = now.toString();
		await tx
			.insert(sourceEvent)
			.values({
				sourceKey: input.sourceKey,
				pluginId,
				kind,
				payload,
				audience,
				context: contextValue,
				payloadHash,
				removed: false,
				updatedAt: stamp,
			})
			.onConflictDoUpdate({
				target: sourceEvent.sourceKey,
				set: {
					payload,
					audience,
					context: contextValue,
					payloadHash,
					removed: false,
					updatedAt: stamp,
				},
			});
		const row = await rowOf(tx, input.sourceKey);
		await reconcile(tx, env, row!, now);
	});
}

/** Removes an event: its source row becomes a tombstone and every target is removed (or cancelled). */
export async function removeSource(
	db: PluginDb,
	env: SourceEnv,
	sourceKey: string,
): Promise<void> {
	const now = env.now();
	await db.transaction(async (tx) => {
		await lockSource(tx, sourceKey);
		const current = await rowOf(tx, sourceKey);
		if (current === undefined || current.removed) return;
		await tx
			.update(sourceEvent)
			.set({ removed: true, updatedAt: now.toString() })
			.where(eq(sourceEvent.sourceKey, sourceKey));
		await reconcile(tx, env, { ...current, removed: true }, now);
	});
}

/** Reconciles one stored source again (its audience, its users' choices), in its own transaction. */
export async function reconcileSource(
	db: PluginDb,
	env: SourceEnv,
	sourceKey: string,
): Promise<void> {
	const now = env.now();
	await db.transaction(async (tx) => {
		await lockSource(tx, sourceKey);
		// The row is read under the lock, so the reconcile sees the latest audience. Source rows are never deleted
		// (links and tasks reference them), so it exists.
		const row = (await rowOf(tx, sourceKey))!;
		await reconcile(tx, env, row, now);
	});
}
