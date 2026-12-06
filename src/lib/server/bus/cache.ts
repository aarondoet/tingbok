/**
 * A cache for data that other instances may change: entries are dropped when a `cache` message
 * names one of their topics, all of them are dropped on every resync (messages may have been
 * lost), and each has a time to live as a safety net (SPEC §3.5). A writer publishes the topic in
 * its transaction with `bus.publish(tx, "cache", topic)`; every instance, the writer's too,
 * receives it after the commit.
 */
import { Temporal } from "#lib/time/temporal.ts";
import type { Bus } from "./types.ts";

/** How long an entry is used when the caller gives no time to live. */
export const CACHE_TTL = { seconds: 30 } as const;

export type CachedOptions = {
	/** The `cache` topics (message payloads) that drop this entry. */
	invalidatedBy: string | readonly string[];
	ttl?: Temporal.DurationLike;
};

export interface BusCache {
	/**
	 * The value for `key`: cached, or loaded by `loader` (concurrent callers share one load). While
	 * an entry lives, its first loader and options apply. A rejected load is not cached.
	 */
	cached<T>(
		key: string,
		loader: () => Promise<T>,
		options: CachedOptions,
	): Promise<T>;
	/** Stops listening to the bus and drops every entry. */
	close(): void;
}

type Entry = {
	value: Promise<unknown>;
	until: Temporal.Instant;
	topics: Set<string>;
};

export function createBusCache(
	bus: Bus,
	clock: () => Temporal.Instant = () => Temporal.Now.instant(),
): BusCache {
	const entries = new Map<string, Entry>();
	const stops = [
		bus.subscribe("cache", ({ payload }) => {
			for (const [key, entry] of entries) {
				if (entry.topics.has(payload)) entries.delete(key);
			}
		}),
		bus.onResync(() => entries.clear()),
	];
	return {
		cached<T>(
			key: string,
			loader: () => Promise<T>,
			{ invalidatedBy, ttl = CACHE_TTL }: CachedOptions,
		): Promise<T> {
			const now = clock();
			const hit = entries.get(key);
			if (hit && now.epochNanoseconds < hit.until.epochNanoseconds) {
				return hit.value as Promise<T>;
			}
			const value = loader();
			const entry: Entry = {
				value,
				until: now.add(ttl),
				topics: new Set(
					typeof invalidatedBy === "string" ? [invalidatedBy] : invalidatedBy,
				),
			};
			entries.set(key, entry);
			// A failed load is forgotten, unless a newer entry has replaced it meanwhile.
			value.catch(() => {
				if (entries.get(key) === entry) entries.delete(key);
			});
			return value;
		},
		close() {
			for (const stop of stops) stop();
			entries.clear();
		},
	};
}
