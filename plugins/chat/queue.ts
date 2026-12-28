/*
 * The queue of the messages. A message is written once for each channel and occasion; its job sends it. An attempt
 * first claims the message for a while, so of several instances one sends it, and when that one stops in between, a
 * job that waits until the claim ends goes on.
 */
import type { OutboundHttp, PluginDb } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import { and, desc, eq, inArray, lt, lte } from "drizzle-orm";
import { post, type Target } from "./services.ts";
import { type Channel, channel, message } from "./schema.ts";
import type { Occasion } from "./types.ts";

/** A message is tried as often as a webhook: once, and eight times again. */
export const ATTEMPTS_MAX = 9;
const FIRST_PAUSE = 30;
const LONGEST_PAUSE = 3600;
/** How long an attempt may take before another one starts; a request gives up after ten seconds. */
const CLAIM = { minutes: 2 };
/** How long the log is kept. */
export const KEEP_DAYS = 90;

export type QueueDeps = {
	db: PluginDb;
	now: () => Temporal.Instant;
	newId: () => string;
	http: OutboundHttp;
	/** The channel with its address opened. */
	open: (channel: Channel) => Target;
	/** Queues the job that sends a message, to start at an instant. */
	enqueue: (id: string, at: Temporal.Instant) => Promise<void>;
	/** Asks the other plugins: the text they leave, or `undefined` when one keeps the message back. */
	review: (message: NewMessage) => Promise<string | undefined>;
};

/** What a message is about, for the plugins that are asked. */
export type NewMessage = {
	channelId: string;
	occasion: Occasion;
	locale: string;
	text: string;
	protocolId?: string;
	typeId?: string;
};

export const isoOf = (instant: Temporal.Instant): string =>
	instant.toString({ smallestUnit: "millisecond" });

/** The pause after a failed attempt, longer each time, and at least what the service asked for. */
export function pauseAfter(attempts: number, waitSeconds = 0): number {
	const own = FIRST_PAUSE * 2 ** (attempts - 1);
	return Math.min(LONGEST_PAUSE, Math.max(own, Math.ceil(waitSeconds)));
}

/** Writes the messages of one occasion, those that are there already left out, and queues their jobs. */
export async function queueMessages(
	deps: QueueDeps,
	occasionKey: string,
	messages: readonly NewMessage[],
): Promise<void> {
	const known = await deps.db
		.select({ channelId: message.channelId })
		.from(message)
		.where(eq(message.occasionKey, occasionKey));
	const done = new Set(known.map(({ channelId }) => channelId));
	const now = deps.now();
	for (const entry of messages) {
		if (done.has(entry.channelId)) continue;
		const text = await deps.review(entry);
		await deps.db
			.insert(message)
			.values({
				id: deps.newId(),
				occasionKey,
				channelId: entry.channelId,
				occasion: entry.occasion,
				state: text === undefined ? "refused" : "queued",
				body: text ?? null,
				attempts: 0,
				dueAt: isoOf(now),
				createdAt: isoOf(now),
			})
			.onConflictDoNothing();
	}
	// Also those an earlier delivery wrote without getting to their jobs. A job too many finds nothing to do.
	const waiting = await deps.db
		.select({ id: message.id })
		.from(message)
		.where(
			and(
				eq(message.occasionKey, occasionKey),
				eq(message.state, "queued"),
				eq(message.attempts, 0),
			),
		);
	for (const { id } of waiting) await deps.enqueue(id, now);
}

/** Makes one attempt to send a message that is due. */
export async function sendMessage(deps: QueueDeps, id: string): Promise<void> {
	const now = deps.now();
	const [found] = await deps.db
		.select()
		.from(message)
		.innerJoin(channel, eq(channel.id, message.channelId))
		.where(
			and(
				eq(message.id, id),
				eq(message.state, "queued"),
				lte(message.dueAt, isoOf(now)),
			),
		);
	if (found === undefined) return;
	const attempts = found.message.attempts + 1;
	const until = now.add(CLAIM);
	// The number of attempts names the attempt: of two that read the same message one wins.
	const claimed = await deps.db
		.update(message)
		.set({ attempts, dueAt: isoOf(until) })
		.where(
			and(
				eq(message.id, id),
				eq(message.state, "queued"),
				eq(message.attempts, attempts - 1),
			),
		)
		.returning({ id: message.id });
	if (claimed.length === 0) return;
	await deps.enqueue(id, until);

	const refusal = await post(
		deps.http,
		deps.open(found.channel),
		// A queued message has its text.
		found.message.body!,
	);
	const own = and(eq(message.id, id), eq(message.attempts, attempts));
	if (refusal === undefined) {
		await deps.db
			.update(message)
			.set({ state: "sent", body: null, lastError: null })
			.where(own);
		return;
	}
	const last = attempts >= ATTEMPTS_MAX;
	const next = deps
		.now()
		.add({ seconds: pauseAfter(attempts, refusal.waitSeconds) });
	await deps.db
		.update(message)
		.set({
			state: last ? "failed" : "queued",
			lastError: refusal.problem,
			dueAt: isoOf(next),
		})
		.where(own);
	if (!last) await deps.enqueue(id, next);
}

/** Queues a failed message again, with all its attempts. False when it is not a failed one. */
export async function sendAgain(deps: QueueDeps, id: string): Promise<boolean> {
	const now = deps.now();
	const changed = await deps.db
		.update(message)
		.set({ state: "queued", attempts: 0, dueAt: isoOf(now) })
		.where(and(eq(message.id, id), eq(message.state, "failed")))
		.returning({ id: message.id });
	if (changed.length === 0) return false;
	await deps.enqueue(id, now);
	return true;
}

/** The newest messages with the names of their channels. */
export const newestMessages = (db: PluginDb, limit: number) =>
	db
		.select({
			id: message.id,
			channel: channel.name,
			occasion: message.occasion,
			state: message.state,
			attempts: message.attempts,
			lastError: message.lastError,
			createdAt: message.createdAt,
		})
		.from(message)
		.innerJoin(channel, eq(channel.id, message.channelId))
		.orderBy(desc(message.createdAt), desc(message.id))
		.limit(limit);

/** Removes the messages that are older than the log goes back. */
export async function removeOld(
	deps: Pick<QueueDeps, "db" | "now">,
): Promise<void> {
	const from = deps.now().subtract({ hours: 24 * KEEP_DAYS });
	await deps.db.delete(message).where(lt(message.createdAt, isoOf(from)));
}

export const channelsOf = (db: PluginDb, ids: readonly string[]) =>
	db
		.select()
		.from(channel)
		.where(inArray(channel.id, [...ids]));
