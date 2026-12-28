/*
 * The events other plugins register (`upsertEvent`, `removeEvent`) and the reconciliation that turns them into
 * calendar targets. A change runs in one transaction under a lock on its source key: the source row is written
 * and one reconciliation batch is queued through the outbox. The batches compute who receives the event and in
 * which calendar, queue one task per target that must change, and remove the links that should no longer hold
 * it. An `everyone` audience is reconciled one page of users per batch, so no change fans out to every user
 * inside one transaction. An unchanged payload queues nothing.
 */
import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import type {
	I18nKey,
	PluginDb,
	PluginId,
	TimezoneContext,
} from "@tingbok/plugin-sdk";
import {
	type AttendeeEnv,
	attendingUsers,
	inviteesOf,
	storeAttendees,
	type StoredInvitee,
} from "./attendees.ts";
import {
	attendee,
	calendar,
	kindSetting,
	link,
	sourceEvent,
	task,
} from "./schema.ts";
import { payloadOf, stableStringify, type StoredPayload } from "./payload.ts";
import { lastEndOf, patternOf } from "./series.ts";
import type {
	CalendarAudience,
	CalendarBeforeWrite,
	CalendarEventInput,
} from "./types.ts";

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
	sharedCalendarOf(
		context: TimezoneContext | null,
	): Promise<string | undefined>;
	/** The registered default of a source kind (`<plugin>/<kind>`), or false when it is not registered. */
	kindDefault(kindKey: string): boolean;
	/**
	 * Shows an event to the other plugins (`event.before-write`) before anything is stored, outside any transaction.
	 * Answers it after their changes, or the reason of a refusal.
	 */
	beforeWrite(
		event: CalendarBeforeWrite,
	): Promise<CalendarBeforeWrite | { refused: I18nKey }>;
	/** Records the task's outbox point in the transaction; its after handler starts the push. */
	queued(
		tx: PluginDb,
		target: { sourceKey: string; calendarId: string; version: number },
	): Promise<void>;
	/**
	 * Records the outbox point of one reconciliation batch in the transaction; its after handler queues the
	 * batch as a job. `change` is unique per change, so a repeated change is not deduplicated by its job key.
	 */
	reconcileQueued(
		tx: PluginDb,
		target: { sourceKey: string; change: string; after?: string },
	): Promise<void>;
	/** The people directory and the keys of the attendees. */
	attendees: AttendeeEnv;
	/** Records in the transaction that the attendees of an event may have to be told something. */
	inviteQueued(tx: PluginDb, sourceKey: string): Promise<void>;
}

/** The kind of the events that somebody creates in a calendar of the app (`createEvent` and the form). */
export const OWN_KIND = "event";
export const OWN_KIND_KEY = `builtin:calendar/${OWN_KIND}`;

/** A source event row as the reconciliation reads it. */
export interface SourceRow {
	sourceKey: string;
	pluginId: string;
	kind: string;
	payload: unknown;
	audience: unknown;
	context: TimezoneContext | null;
	revision: number;
	/** The calendar an own event was created in; null for another plugin's, and once the calendar is gone. */
	calendarId: string | null;
	createdBy: string | null;
	removed: boolean;
	updatedAt: string;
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

/** The users an audience names, except through `everyone`: the listed users and the members of its groups. */
export async function explicitUsers(
	env: Pick<SourceEnv, "users">,
	audience: CalendarAudience,
): Promise<string[]> {
	const users = new Set(audience.users ?? []);
	if (audience.groups !== undefined && audience.groups.length > 0) {
		for (const id of await env.users.withGroups(audience.groups)) users.add(id);
	}
	return [...users];
}

/** Takes the transaction's lock on one source key, so two changes of one event run one after the other. */
export async function lockSource(
	tx: PluginDb,
	sourceKey: string,
): Promise<void> {
	// raw-sql: a transaction-scoped advisory lock keyed by the source key; Drizzle has no helper for pg_advisory_xact_lock.
	await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${sourceKey}))`);
}

/** Users per batch of an `everyone` audience: one page of the user list. */
export const RECONCILE_BATCH = 200;

/**
 * The calendars that the given users' choices (or their defaults) send an event of one kind to. A user who has
 * the kind disabled gets none; the shared calendar is not among them (see `sharedTargetOf`).
 */
async function userTargets(
	tx: PluginDb,
	env: SourceEnv,
	kindKey: string,
	users: readonly string[],
): Promise<Set<string>> {
	const wanted = new Set<string>();
	if (users.length === 0) return wanted;
	const settings = await tx
		.select()
		.from(kindSetting)
		.where(
			and(
				eq(kindSetting.kindKey, kindKey),
				inArray(kindSetting.userId, [...users]),
			),
		);
	const defaults = await tx
		.select()
		.from(calendar)
		.where(
			and(inArray(calendar.ownerId, [...users]), eq(calendar.isDefault, true)),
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
					.where(and(inArray(calendar.id, chosenIds), eq(calendar.push, true)));
	const settingOf = new Map(
		settings.map((setting) => [setting.userId, setting]),
	);
	const defaultOf = new Map(
		defaults.map((row) => [row.ownerId as string, row.id]),
	);
	const pushable = new Set(chosen.map((row) => row.id));
	const kindDefault = env.kindDefault(kindKey);
	for (const userId of users) {
		const setting = settingOf.get(userId);
		if (!(setting ? setting.enabled : kindDefault)) continue;
		const target =
			setting?.calendarId && pushable.has(setting.calendarId)
				? setting.calendarId
				: defaultOf.get(userId);
		if (target !== undefined) wanted.add(target);
	}
	return wanted;
}

/** The shared calendar an event goes to: when its audience takes shared calendars and it may be pushed to now. */
async function sharedTargetOf(
	tx: PluginDb,
	env: SourceEnv,
	row: SourceRow,
	audience: CalendarAudience,
): Promise<string | undefined> {
	if (row.removed || audience.sharedCalendar !== true) return undefined;
	const shared = await env.sharedCalendarOf(row.context);
	if (shared === undefined) return undefined;
	return (await receivesEvents(tx, shared)) ? shared : undefined;
}

/** Whether a calendar receives events now. */
async function receivesEvents(
	tx: PluginDb,
	calendarId: string,
): Promise<boolean> {
	const [found] = await tx
		.select({ id: calendar.id })
		.from(calendar)
		.where(and(eq(calendar.id, calendarId), eq(calendar.push, true)));
	return found !== undefined;
}

/** One batch of a reconciliation: which source, which change it serves, and the page of users it starts at. */
export interface ReconcileBatch {
	sourceKey: string;
	change: string;
	/** The last user of the previous page; absent in the first batch. */
	after?: string;
}

/**
 * One batch of the reconciliation of a source, in one transaction under its lock. An `everyone` audience goes
 * through its users one page (`RECONCILE_BATCH`) at a time; any other audience is one batch of its listed users
 * and group members. A batch queues the write of every target its users should have (and of the shared calendar,
 * in the first batch), removes the links of its users that should not hold the event any more, and queues the next
 * page. It reads the source row when it runs, so whichever chain runs it writes the latest change.
 */
export async function reconcileBatch(
	db: PluginDb,
	env: SourceEnv,
	batch: ReconcileBatch,
): Promise<void> {
	await db.transaction(async (tx) => {
		await lockSource(tx, batch.sourceKey);
		const row = await rowOf(tx, batch.sourceKey);
		if (row === undefined) return;
		const audience = normalizeAudience(row.audience as CalendarAudience);
		const own = `${row.pluginId}/${row.kind}` === OWN_KIND_KEY;
		const everyone = audience.everyone === true;
		const first = batch.after === undefined;
		// Explicit audiences are one batch; an `everyone` page after the first one that is empty has nothing left.
		if (!everyone && !first) return;

		let users: string[];
		let next: string | undefined;
		if (everyone) {
			const page = await env.users.list({
				...(batch.after === undefined ? {} : { after: batch.after }),
				limit: RECONCILE_BATCH,
			});
			users = page.map((user) => user.id);
			if (users.length === 0 && !first) return;
			next =
				page.length === RECONCILE_BATCH ? users[users.length - 1] : undefined;
		} else if (own) {
			users = await attendingUsers(tx, env.attendees.people, row.sourceKey);
		} else {
			users = await explicitUsers(env, audience);
		}

		const wanted = row.removed
			? new Set<string>()
			: await userTargets(tx, env, `${row.pluginId}/${row.kind}`, users);
		const shared = first
			? await sharedTargetOf(tx, env, row, audience)
			: undefined;
		if (shared !== undefined) wanted.add(shared);
		// The calendar an event was created in keeps it, but gets no changes while it does not receive events.
		const home = row.removed ? null : row.calendarId;
		if (home !== null && (await receivesEvents(tx, home))) wanted.add(home);

		// The links this batch may remove: those of its users' calendars, and in the first batch of an `everyone`
		// audience the shared calendar's links. An explicit audience covers every link of the event.
		const scope = everyone
			? or(
					inArray(calendar.ownerId, users),
					first ? isNull(calendar.ownerId) : undefined,
				)
			: undefined;
		const candidates = await tx
			.select({ calendarId: link.calendarId, state: link.state })
			.from(link)
			.innerJoin(calendar, eq(calendar.id, link.calendarId))
			.where(and(eq(link.sourceKey, batch.sourceKey), scope));

		const now = env.now();
		const stamp = now.toString();
		const ids = [
			...new Set([...wanted, ...candidates.map((item) => item.calendarId)]),
		];
		const existing =
			ids.length === 0
				? []
				: await tx
						.select()
						.from(link)
						.where(
							and(
								eq(link.sourceKey, batch.sourceKey),
								inArray(link.calendarId, ids),
							),
						);
		const tasks =
			ids.length === 0
				? []
				: await tx
						.select()
						.from(task)
						.where(
							and(
								eq(task.sourceKey, batch.sourceKey),
								inArray(task.calendarId, ids),
							),
						);
		const uid = uidOf(batch.sourceKey, env.baseUrl);
		const queue = async (calendarId: string, kind: "put" | "delete") => {
			const version =
				(tasks.find((item) => item.calendarId === calendarId)?.version ?? 0) +
				1;
			await tx
				.insert(task)
				.values({
					id: newId(),
					sourceKey: batch.sourceKey,
					calendarId,
					kind,
					version,
					attempts: 0,
					createdAt: stamp,
					updatedAt: stamp,
				})
				.onConflictDoUpdate({
					target: [task.sourceKey, task.calendarId],
					set: {
						kind,
						version,
						attempts: 0,
						lastError: null,
						updatedAt: stamp,
					},
				});
			await env.queued(tx, {
				sourceKey: batch.sourceKey,
				calendarId,
				version,
			});
		};
		for (const calendarId of wanted) {
			if (!existing.some((item) => item.calendarId === calendarId)) {
				await tx
					.insert(link)
					.values({
						id: newId(),
						sourceKey: batch.sourceKey,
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
		for (const item of candidates) {
			if (wanted.has(item.calendarId)) continue;
			if (item.state === "cancelled" || item.calendarId === home) continue;
			await queue(item.calendarId, "delete");
		}

		if (next !== undefined) {
			await env.reconcileQueued(tx, {
				sourceKey: batch.sourceKey,
				change: batch.change,
				after: next,
			});
		}
	});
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
		revision: found.revision,
		calendarId: found.calendarId,
		createdBy: found.createdBy,
		removed: found.removed,
		updatedAt: found.updatedAt,
	};
}

/** An event to store: what it says, who gets it and who is invited. */
export interface SourceWrite {
	sourceKey: string;
	pluginId: string;
	kind: string;
	payload: StoredPayload;
	audience: CalendarAudience;
	context: TimezoneContext | null;
	invitees: readonly StoredInvitee[];
	/** For an event that somebody creates in a calendar of the app. */
	calendarId?: string;
	createdBy?: string;
	/** For a series that begins as the later dates of another one: the key of that one. */
	follows?: string;
}

/**
 * Whether two versions of an event are at another time, so that an answer to one says nothing about the other. A series
 * that gets another end or another single date stays the same one.
 */
export const movedFrom = (before: StoredPayload, after: StoredPayload) =>
	before.start !== after.start ||
	before.end !== after.end ||
	patternOf(before) !== patternOf(after);

/** The day of a series that never ends, as `pending_until` has it. */
const NEVER = "9999-12-31";

/** The last day that the attendees of an event know of or are about to be told about. */
function pendingUntil({
	payload,
	pendingUntil: before,
}: typeof sourceEvent.$inferSelect): string {
	// Which day it is does not depend on the zone more than a change is worth telling.
	const last =
		lastEndOf(payload as StoredPayload, "UTC")
			?.toString()
			.slice(0, 10) ?? NEVER;
	return before !== null && before > last ? before : last;
}

/**
 * Stores an event in a transaction, with its attendees, and queues its calendars and its mails. Answers false for one
 * that says the same as before.
 */
export async function writeSource(
	tx: PluginDb,
	env: SourceEnv,
	event: SourceWrite,
): Promise<boolean> {
	const { sourceKey, payload, audience, context, invitees } = event;
	await lockSource(tx, sourceKey);
	const [current] = await tx
		.select()
		.from(sourceEvent)
		.where(eq(sourceEvent.sourceKey, sourceKey));
	const payloadHash = hashOf(
		stableStringify({
			payload,
			audience,
			context,
			attendees: invitees.length === 0 ? undefined : invitees,
		}),
	);
	const live = current !== undefined && !current.removed;
	if (live && current.payloadHash === payloadHash) return false;
	const stamp = env.now().toString();
	const values = {
		payload,
		audience,
		context,
		payloadHash,
		removed: false,
		updatedAt: stamp,
		pendingUntil: live ? pendingUntil(current) : null,
	};
	await tx
		.insert(sourceEvent)
		.values({
			sourceKey,
			pluginId: event.pluginId,
			kind: event.kind,
			calendarId: event.calendarId ?? null,
			createdBy: event.createdBy ?? null,
			follows: event.follows ?? null,
			...values,
		})
		.onConflictDoUpdate({
			target: sourceEvent.sourceKey,
			set: { ...values, revision: (current?.revision ?? 0) + 1 },
		});
	const { invites } = await storeAttendees(
		tx,
		env.attendees,
		sourceKey,
		invitees,
		{
			askAgain: !live || movedFrom(current.payload as StoredPayload, payload),
			stamp,
		},
	);
	if (invites) await env.inviteQueued(tx, sourceKey);
	await env.reconcileQueued(tx, { sourceKey, change: newId() });
	return true;
}

/**
 * Writes an event: shows it to the other plugins, stores the source row and reconciles its targets, in one
 * transaction. An event whose payload, audience and time zone context are unchanged (and which is not removed)
 * changes nothing. A refused event is removed where it was written before.
 */
export async function upsertSource(
	db: PluginDb,
	env: SourceEnv,
	input: CalendarEventInput,
	context: TimezoneContext | undefined,
	callerId: PluginId,
	kindKnown: (kindKey: string) => boolean,
): Promise<{ refused?: I18nKey }> {
	const { pluginId, kind, kindKey } = parseSourceKey(input.sourceKey, callerId);
	if (!kindKnown(kindKey)) {
		throw new RangeError(`The source kind ${kindKey} is not registered`);
	}
	const shown = await env.beforeWrite({ ...input, sender: callerId, context });
	if ("refused" in shown) {
		await removeSource(db, env, input.sourceKey);
		return { refused: shown.refused };
	}
	const event: SourceWrite = {
		sourceKey: input.sourceKey,
		pluginId,
		kind,
		payload: payloadOf(shown),
		audience: normalizeAudience(shown.audience ?? {}),
		context: context ?? null,
		invitees: await inviteesOf(env.attendees.people, shown.attendees ?? []),
	};
	await db.transaction(async (tx) => {
		await writeSource(tx, env, event);
	});
	return {};
}

/**
 * Removes an event: its source row becomes a tombstone and every target is removed (or cancelled). The attendees are
 * told that it is cancelled; without `notify` their invitations just end.
 */
export async function removeSource(
	db: PluginDb,
	env: SourceEnv,
	sourceKey: string,
	{ notify = true }: { notify?: boolean } = {},
): Promise<void> {
	const now = env.now();
	await db.transaction(async (tx) => {
		await lockSource(tx, sourceKey);
		const current = await rowOf(tx, sourceKey);
		if (current === undefined || current.removed) return;
		await tx
			.update(sourceEvent)
			.set({
				removed: true,
				revision: current.revision + 1,
				updatedAt: now.toString(),
			})
			.where(eq(sourceEvent.sourceKey, sourceKey));
		if (notify) await env.inviteQueued(tx, sourceKey);
		else await tx.delete(attendee).where(eq(attendee.sourceKey, sourceKey));
		await env.reconcileQueued(tx, { sourceKey, change: newId() });
	});
}
