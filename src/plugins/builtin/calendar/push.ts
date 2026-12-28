/*
 * The push worker: writes one event to one calendar, or removes it (or cancels it), for one task. It is
 * idempotent and converges on retry: the calendar text is compared with the hash of the last write, and the service
 * overwrites or recreates its event (see `CalendarProvider.write`). The link records what was written only after the
 * service answered, so a crash in between is simply repeated.
 */
import { and, eq } from "drizzle-orm";
import type { PluginDb, TimezoneContext } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { attendeesFor, type InvitedPeople } from "./attendees.ts";
import { buildIcs } from "./ics.ts";
import { connect, type ProviderEnv } from "./providers.ts";
import { hashOf, newId, uidOf } from "./source.ts";
import { detailsOf, icsOf, type StoredPayload } from "./payload.ts";
import { calendar, account, link, sourceEvent, task } from "./schema.ts";
import type { CalendarAttendee, CalendarEventDetails } from "./types.ts";

/** The services a push needs from the plugin. */
export interface PushEnv extends ProviderEnv {
	now(): Temporal.Instant;
	baseUrl: string;
	/** `delete` removes events from calendars, `cancel` marks them cancelled (the instance setting). */
	removeMode(): Promise<"delete" | "cancel">;
	/** The time zone of an event's context (`ctx.time.getTimezone`). */
	zoneOf(context: TimezoneContext | null): Promise<string>;
	people: Pick<InvitedPeople, "person" | "userOf">;
}

/** The job a push runs for: one target of one event, at the version the job was queued for. */
export interface PushJob {
	sourceKey: string;
	calendarId: string;
	version: number;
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

/** What a calendar gets of an event: its details, the attendees when its owner may see them, and the calendar text. */
export async function copyOf(
	db: PluginDb,
	env: Pick<PushEnv, "people">,
	{
		source,
		ownerId,
		uid,
		zone,
		cancelledAt,
	}: {
		source: typeof sourceEvent.$inferSelect;
		/** The owner of the calendar; null for a shared one. */
		ownerId: string | null;
		uid: string;
		zone: string;
		/** When the event is written as cancelled because it was removed. */
		cancelledAt?: Temporal.Instant;
	},
): Promise<{
	event: CalendarEventDetails;
	attendees?: CalendarAttendee[];
	ics: string;
}> {
	const payload = source.payload as StoredPayload;
	const attendees = await attendeesFor(db, env.people, source, ownerId);
	const seen = attendees === undefined ? {} : { attendees };
	const ics = buildIcs(
		{
			...icsOf(payload),
			...seen,
			uid,
			sequence: source.revision,
			stamp: cancelledAt ?? Temporal.Instant.from(source.updatedAt),
			...(cancelledAt === undefined ? {} : { status: "CANCELLED" }),
		},
		zone,
	);
	return {
		event: {
			...detailsOf(payload),
			...(cancelledAt === undefined ? {} : { status: "cancelled" }),
		},
		...seen,
		ics,
	};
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
	const service = connect(db, env, owner);
	const uid = existing?.uid ?? uidOf(job.sourceKey, env.baseUrl);
	const removing = source.removed || unwanted;
	const mode = await env.removeMode();
	const stamp = env.now();

	if (removing) {
		// Nothing is on the server yet (no object for the link), so there is nothing to cancel either.
		if (mode === "delete" || existing === undefined || existing.href === null) {
			if (existing !== undefined) {
				if (existing.href) {
					const { href: id, etag } = existing;
					await service.call((provider, opened) =>
						provider.remove(opened, {
							calendarId: targetCalendar.href,
							id,
							...(etag === null ? {} : { version: etag }),
						}),
					);
				}
				await db.delete(link).where(eq(link.id, existing.id));
			}
			return;
		}
		if (existing.state === "cancelled") return;
	}

	const zone = await env.zoneOf(source.context);
	const { event, attendees, ics } = await copyOf(db, env, {
		source,
		ownerId: targetCalendar.ownerId,
		uid,
		zone,
		...(removing ? { cancelledAt: stamp } : {}),
	});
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
	const written = await service.call((provider, opened) =>
		provider.write(opened, {
			calendarId: targetCalendar.href,
			...(existing?.href ? { id: existing.href } : {}),
			...(existing?.etag ? { version: existing.etag } : {}),
			uid,
			event,
			...(attendees === undefined ? {} : { attendees }),
			timeZone: zone,
			ics,
		}),
	);
	const at = stamp.toString();
	const values = {
		href: written.id,
		etag: written.version ?? null,
		lastPushedHash: hash,
		// A copy changed in the calendar was overwritten: the event stays flagged until the next write.
		state: removing
			? "cancelled"
			: written.overwritten === true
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
