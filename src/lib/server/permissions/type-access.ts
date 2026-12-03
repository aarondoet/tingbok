/*
 * The meeting types' access lists for the policy: loaded from `meeting_type_access` and kept in a
 * per-instance cache. Every write path invalidates it (`invalidate()`; across instances through
 * the bus once it exists), and a short time to live bounds staleness as a safety net (SPEC §3.5).
 */
import type { Temporal } from "#lib/time/temporal.ts";
import type { Database } from "../db/client.ts";
import {
	LEVELS,
	type Level,
	type TypeAccess,
	type TypeAccessSnapshot,
} from "./types.ts";

/** How long a loaded snapshot is used before it is loaded again. */
export const TYPE_ACCESS_TTL = { seconds: 30 } as const;

/** Loads every meeting type's access data. */
export async function loadTypeAccess(
	db: Database,
): Promise<TypeAccessSnapshot> {
	const types = await db.query.meetingType.findMany({
		with: { access: true },
	});
	const snapshot = new Map<string, TypeAccess>();
	for (const type of types) {
		const lists = Object.fromEntries(
			LEVELS.map((level) => [level, new Set<string>()]),
		) as Record<Level, Set<string>>;
		for (const row of type.access) lists[row.level].add(row.groupName);
		snapshot.set(type.id, { anonymousRead: type.anonymousRead, lists });
	}
	return snapshot;
}

export interface TypeAccessCache {
	/** The current snapshot: cached, or loaded when stale or invalidated. */
	get(): Promise<TypeAccessSnapshot>;
	/** Drops the cached snapshot (and the result of a load in flight). */
	invalidate(): void;
}

export function createTypeAccessCache(options: {
	load: () => Promise<TypeAccessSnapshot>;
	clock: () => Temporal.Instant;
	ttl?: Temporal.DurationLike;
}): TypeAccessCache {
	const { load, clock, ttl = TYPE_ACCESS_TTL } = options;
	let cached:
		{ snapshot: TypeAccessSnapshot; until: Temporal.Instant } | undefined;
	let pending: Promise<TypeAccessSnapshot> | undefined;
	let generation = 0;

	return {
		async get() {
			if (cached && clock().epochNanoseconds < cached.until.epochNanoseconds) {
				return cached.snapshot;
			}
			if (pending) return pending;
			const started = generation;
			const until = clock().add(ttl);
			pending = load().then(
				(snapshot) => {
					if (started === generation) {
						cached = { snapshot, until };
						pending = undefined;
					}
					return snapshot;
				},
				(error: unknown) => {
					if (started === generation) pending = undefined;
					throw error;
				},
			);
			return pending;
		},
		invalidate() {
			generation += 1;
			cached = undefined;
			pending = undefined;
		},
	};
}
