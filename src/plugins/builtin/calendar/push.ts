/*
 * The push worker: writes one event to one calendar, or removes it (or cancels it), for one task. It is
 * idempotent and converges on retry: the calendar text is compared with the hash of the last write, a create
 * that finds the object refetches its ETag and updates it, an update that fails its ETag check overwrites the
 * newer calendar-side version (Q19: the app's version wins at its next change), and a 404 on update recreates
 * the object. The link records what was written only after the server answered, so a crash in between is
 * simply repeated.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { PluginDb, TimezoneContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import {
	createObject,
	currentCopy,
	currentEtag,
	type DavConnection,
	deleteObject,
	updateObject,
} from "./dav.ts";
import { buildIcs, type IcsStatus } from "./ics.ts";
import {
	hashOf,
	type StoredPayload,
	uidOf,
	wallClocksOf,
	newId,
} from "./source.ts";
import { calendar, account, link, sourceEvent, task } from "./schema.ts";

/** The services a push needs from the plugin. */
export interface PushEnv {
	now(): Temporal.Instant;
	baseUrl: string;
	/** `delete` removes events from calendars, `cancel` marks them cancelled (the instance setting). */
	removeMode(): Promise<"delete" | "cancel">;
	/** The time zone of an event's context (`ctx.time.getTimezone`). */
	zoneOf(context: TimezoneContext | null): Promise<string>;
	/** The connection of an account: its server, its user and its password (opened here). */
	connectionOf(accountRow: {
		id: string;
		serverUrl: string;
		username: string;
		sealedPassword: string;
	}): DavConnection;
}

/** The job a push runs for: one target of one event, at the version the job was queued for. */
export interface PushJob {
	sourceKey: string;
	calendarId: string;
	version: number;
}

/** A write the server refused (its status is in the message). */
export class PushError extends Error {
	override name = "PushError";
	readonly status: number;

	constructor(status: number, action: string) {
		super(`The calendar server refused the ${action} (HTTP ${status})`);
		this.status = status;
	}
}

const STATUS: Record<"confirmed" | "tentative" | "cancelled", IcsStatus> = {
	confirmed: "CONFIRMED",
	tentative: "TENTATIVE",
	cancelled: "CANCELLED",
};

/** A status of the 2xx range. */
function succeeded(status: number): boolean {
	return status >= 200 && status < 300;
}

/**
 * The file name of a new object: the SHA-256 of its UID, as `.ics`. A UID holds a source key, which has `/` and
 * `:`; a server reads an encoded `/` (`%2F`) as a path separator and refuses the write, so the name is a hash.
 * It is the same for every write of the UID, so one event has one object.
 */
export function filenameFor(uid: string): string {
	return `${createHash("sha256").update(uid, "utf8").digest("hex")}.ics`;
}

/**
 * Writes the calendar text: updates the object when the link knows it (refetching the ETag on a conflict and
 * overwriting), and creates it otherwise (if it turns out to exist, the same update runs). Returns the object's
 * address and ETag, and whether a copy changed in the calendar was overwritten (a conflict on the update or the
 * create).
 */
export async function putEvent(
	connection: DavConnection,
	target: {
		calendarHref: string;
		filename: string;
		href?: string | null;
		etag?: string | null;
	},
	iCalString: string,
): Promise<{ href: string; etag: string | null; overwritten: boolean }> {
	if (target.href) {
		const known = target.href;
		const first =
			target.etag !== undefined && target.etag !== null
				? await updateObject(connection, known, target.etag, iCalString)
				: undefined;
		if (first !== undefined && succeeded(first.status)) {
			return { href: known, etag: first.etag, overwritten: false };
		}
		if (first === undefined || first.status === 412 || first.status === 404) {
			// A conflict means the copy changed since the link was written, unless it already holds this text (an
			// earlier attempt of this push wrote it and then stopped before it stored the new ETag).
			const changed =
				first?.status === 412 &&
				(await currentCopy(connection, known)) !== iCalString;
			const current = await currentEtag(connection, known);
			if (current !== null) {
				const again = await updateObject(
					connection,
					known,
					current,
					iCalString,
				);
				if (succeeded(again.status)) {
					return { href: known, etag: again.etag, overwritten: changed };
				}
			}
		} else {
			throw new PushError(first.status, "update");
		}
	}
	const created = await createObject(
		connection,
		target.calendarHref,
		target.filename,
		iCalString,
	);
	if (succeeded(created.status)) {
		return { href: created.href, etag: created.etag, overwritten: false };
	}
	if (created.status === 412) {
		const changed =
			(await currentCopy(connection, created.href)) !== iCalString;
		const current = await currentEtag(connection, created.href);
		if (current !== null) {
			const updated = await updateObject(
				connection,
				created.href,
				current,
				iCalString,
			);
			if (succeeded(updated.status)) {
				return {
					href: created.href,
					etag: updated.etag,
					overwritten: changed,
				};
			}
		}
	}
	throw new PushError(created.status, "create");
}

/** Removes an object: with its ETag, and again without it when the server reports a conflict. */
export async function removeObject(
	connection: DavConnection,
	href: string,
	etag: string | null,
): Promise<void> {
	let answer = await deleteObject(connection, href, etag);
	if (answer.status === 412) {
		const current = await currentEtag(connection, href);
		if (current === null) return;
		answer = await deleteObject(connection, href, current);
	}
	if (!succeeded(answer.status) && answer.status !== 404) {
		throw new PushError(answer.status, "delete");
	}
}

/** Runs one push job: brings one target in line with its event, then removes the task it was for. */
export async function runPush(
	db: PluginDb,
	env: PushEnv,
	job: PushJob,
): Promise<void> {
	// The task with its event and its calendar's account: the foreign keys make them exist together.
	const [found] = await db
		.select({ task, source: sourceEvent, target: calendar, owner: account })
		.from(task)
		.innerJoin(sourceEvent, eq(sourceEvent.sourceKey, task.sourceKey))
		.innerJoin(calendar, eq(calendar.id, task.calendarId))
		.innerJoin(account, eq(account.id, calendar.accountId))
		.where(
			and(
				eq(task.sourceKey, job.sourceKey),
				eq(task.calendarId, job.calendarId),
			),
		);
	if (found === undefined) return;
	const { task: current, source, target, owner } = found;
	try {
		// A `delete` task removes the target: its event is gone for it (the source was removed, or the target is
		// no longer wanted, as when a user disables the kind).
		await converge(
			db,
			env,
			job,
			{ source, target, owner },
			current.kind === "delete",
		);
	} catch (error) {
		await db
			.update(task)
			.set({
				attempts: current.attempts + 1,
				lastError: error instanceof Error ? error.message : String(error),
				updatedAt: env.now().toString(),
			})
			.where(eq(task.id, current.id));
		throw error;
	}
	// A newer change of the same target bumped the version: its own job finishes it.
	await db
		.delete(task)
		.where(and(eq(task.id, current.id), eq(task.version, current.version)));
}

/** Writes or removes the target as the event says now. */
async function converge(
	db: PluginDb,
	env: PushEnv,
	job: PushJob,
	joined: {
		source: typeof sourceEvent.$inferSelect;
		target: typeof calendar.$inferSelect;
		owner: typeof account.$inferSelect;
	},
	unwanted: boolean,
): Promise<void> {
	const { source, owner } = joined;
	const targetCalendar = joined.target;
	const [existing] = await db
		.select()
		.from(link)
		.where(
			and(
				eq(link.sourceKey, job.sourceKey),
				eq(link.calendarId, job.calendarId),
			),
		);
	const connection = env.connectionOf(owner);
	const uid = existing?.uid ?? uidOf(job.sourceKey, env.baseUrl);
	const payload = source.payload as StoredPayload;
	const removing = source.removed || unwanted;
	const mode = await env.removeMode();
	const stamp = env.now();

	if (removing) {
		// Nothing is on the server yet (no object for the link), so there is nothing to cancel either.
		if (mode === "delete" || existing === undefined || existing.href === null) {
			if (existing !== undefined) {
				if (existing.href) {
					await removeObject(connection, existing.href, existing.etag);
				}
				await db.delete(link).where(eq(link.id, existing.id));
			}
			return;
		}
		if (existing.state === "cancelled") return;
	}

	const status = removing ? STATUS.cancelled : STATUS[payload.status];
	const { start, end } = wallClocksOf(payload);
	const zone = await env.zoneOf(source.context);
	const ics = buildIcs(
		{
			uid,
			stamp: removing ? stamp : Temporal.Instant.from(source.updatedAt),
			title: payload.title,
			start,
			...(end === undefined ? {} : { end }),
			...(payload.description === undefined
				? {}
				: { description: payload.description }),
			...(payload.location === undefined ? {} : { location: payload.location }),
			...(payload.url === undefined ? {} : { url: payload.url }),
			status,
		},
		zone,
	);
	const hash = hashOf(ics);
	// A removal never has the same text as the event it cancels, so an unchanged write is a synced event.
	if (
		existing !== undefined &&
		existing.href &&
		existing.lastPushedHash === hash &&
		existing.state === "synced"
	) {
		return;
	}
	const written = await putEvent(
		connection,
		{
			calendarHref: targetCalendar.href,
			filename: filenameFor(uid),
			href: existing?.href ?? null,
			etag: existing?.etag ?? null,
		},
		ics,
	);
	const at = stamp.toString();
	const values = {
		href: written.href,
		etag: written.etag,
		lastPushedHash: hash,
		// A copy changed in the calendar was overwritten: the event stays flagged until the next write.
		state: removing
			? "cancelled"
			: written.overwritten
				? "externally_modified"
				: "synced",
		updatedAt: at,
	};
	// Reconciling creates the link before the push; the upsert also covers a link that was removed meanwhile.
	await db
		.insert(link)
		.values({
			id: existing?.id ?? newId(),
			sourceKey: job.sourceKey,
			calendarId: job.calendarId,
			uid,
			...values,
			createdAt: at,
		})
		.onConflictDoUpdate({
			target: [link.sourceKey, link.calendarId],
			set: values,
		});
}
