/**
 * The signed-in user's own sessions: the list on the sessions page and signing out everywhere
 * else. A session is one signed-in browser (better-auth's `session` row).
 */
import { and, eq, ne } from "drizzle-orm";
import { instantFromDate, dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database, Transaction } from "../db/client.ts";
import { session } from "../db/schema/index.ts";
import { type Logger, logger } from "../log.ts";
import { type BrowserSummary, summarizeUserAgent } from "./user-agent.ts";

/** One active session, as the sessions page shows it. */
export type SessionSummary = {
	id: string;
	/** The session of the request that asks. */
	current: boolean;
	/** "Browser on system", when the user agent is recognised. */
	browser: BrowserSummary | null;
	/** The raw user-agent text (shown when it is not recognised). */
	userAgent: string | null;
	ipAddress: string | null;
	startedAt: Temporal.Instant;
	expiresAt: Temporal.Instant;
};

/**
 * The user's sessions that have not expired at `now`: the current one first, then the most
 * recently started.
 */
export async function listSessions(
	database: Database | Transaction,
	userId: string,
	currentSessionId: string,
	now: Temporal.Instant = Temporal.Now.instant(),
): Promise<SessionSummary[]> {
	const rows = await database.query.session.findMany({
		where: { userId, expiresAt: { gt: dateFromInstant(now) } },
		columns: {
			id: true,
			userAgent: true,
			ipAddress: true,
			createdAt: true,
			expiresAt: true,
		},
		orderBy: { createdAt: "desc" },
	});
	return rows
		.map((row) => ({
			id: row.id,
			current: row.id === currentSessionId,
			browser: summarizeUserAgent(row.userAgent),
			userAgent: row.userAgent,
			ipAddress: row.ipAddress,
			startedAt: instantFromDate(row.createdAt),
			expiresAt: instantFromDate(row.expiresAt),
		}))
		.sort((a, b) => Number(b.current) - Number(a.current));
}

/**
 * The payload of `session.ended-others`: the user signed out on every other browser and kept
 * `keptSessionId`.
 */
export type OtherSessionsEndedPayload = {
	userId: string;
	keptSessionId: string;
	endedSessionIds: string[];
};

/** Receives `session.ended-others` inside the transaction that ends the sessions. */
export type SessionEvents = {
	otherSessionsEnded(
		tx: Transaction,
		payload: OtherSessionsEndedPayload,
	): void | Promise<void>;
};

/** The session events as log entries, until the audit log records them. */
export function loggedSessionEvents(
	log: Pick<Logger, "info"> = logger,
): SessionEvents {
	return {
		otherSessionsEnded: (_tx, payload) =>
			log.info(
				{ hook: "session.ended-others", ...payload },
				"User signed out on their other browsers",
			),
	};
}

/**
 * Ends every session of the user except `keptSessionId` and reports it as
 * `session.ended-others`, in the caller's transaction. Returns how many sessions ended.
 */
export async function endOtherSessions(
	tx: Transaction,
	userId: string,
	keptSessionId: string,
	events: SessionEvents = loggedSessionEvents(),
): Promise<{ ended: number }> {
	const ended = await tx
		.delete(session)
		.where(and(eq(session.userId, userId), ne(session.id, keptSessionId)))
		.returning({ id: session.id });
	const endedSessionIds = ended.map((row) => row.id).sort();
	await events.otherSessionsEnded(tx, {
		userId,
		keptSessionId,
		endedSessionIds,
	});
	return { ended: endedSessionIds.length };
}
