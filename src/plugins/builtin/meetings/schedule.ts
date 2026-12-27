/*
 * What other plugins hear about the meetings still to come. Every planned protocol is a meeting, whether a meeting
 * block, a recurrence or a person planned it. `scheduled` holds what was last announced of each, so the hooks,
 * which may run twice and in any order, announce a difference exactly once.
 *
 * Every pass over one protocol runs under a transaction-scoped advisory lock on it and reads the protocol after it
 * has the lock, so of two instances the later one sees what the first one announced.
 */
import type { PluginDb } from "@tingbok/plugin-sdk";
import { eq, sql } from "drizzle-orm";
import { scheduled } from "./schema.ts";
import type { MeetingMoved, MeetingPlanned } from "./types.ts";

/** What the schedule reads from the host, and where it announces. */
export interface SchedulePorts {
	db: PluginDb;
	/**
	 * The meeting as its protocol names it; `started` once it is no longer planned, `unreadable` while its front
	 * matter is not valid, undefined when it is gone.
	 */
	current(
		protocolId: string,
	): Promise<MeetingPlanned | "started" | "unreadable" | undefined>;
	planned(tx: PluginDb, event: MeetingPlanned): Promise<void>;
	moved(tx: PluginDb, event: MeetingMoved): Promise<void>;
	cancelled(tx: PluginDb, event: MeetingPlanned): Promise<void>;
}

/** When and where a meeting takes place. */
const placeOf = ({
	date,
	location,
}: {
	date: string;
	location?: string | null | undefined;
}) => ({ date, ...(location == null ? {} : { location }) });

/** Compares a protocol with what was last announced of its meeting, and announces the difference. */
export async function followSchedule(
	ports: SchedulePorts,
	protocolId: string,
): Promise<void> {
	await ports.db.transaction(async (tx) => {
		// raw-sql: a transaction-scoped advisory lock per protocol; Drizzle has no helper for it.
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${`builtin:meetings/schedule:${protocolId}`}))`,
		);
		const [known] = await tx
			.select()
			.from(scheduled)
			.where(eq(scheduled.protocolId, protocolId));
		const now = await ports.current(protocolId);
		if (now === "unreadable") return;
		if (now === undefined || now === "started") {
			if (known === undefined) return;
			await tx.delete(scheduled).where(eq(scheduled.protocolId, protocolId));
			// A meeting that has started took place: only one whose protocol is gone was cancelled.
			if (now === undefined) {
				const { typeId } = known;
				await ports.cancelled(tx, { protocolId, typeId, ...placeOf(known) });
			}
			return;
		}
		const { typeId, date } = now;
		const values = { typeId, date, location: now.location ?? null };
		if (known === undefined) {
			await tx.insert(scheduled).values({ protocolId, ...values });
			await ports.planned(tx, now);
			return;
		}
		if (known.date === date && known.location === values.location) return;
		await tx
			.update(scheduled)
			.set(values)
			.where(eq(scheduled.protocolId, protocolId));
		await ports.moved(tx, { ...now, from: placeOf(known) });
	});
}
