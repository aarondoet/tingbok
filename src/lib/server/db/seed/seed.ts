/**
 * Seeds: demo data for development and the README screenshots (`npm run seed`). Never part of the
 * production build or image (scripts/check-no-test-routes.ts looks for `SEED_LOCK`'s text).
 *
 * A seed is idempotent: running it again changes nothing (upsert by natural key, or check first).
 * All seeds of a run share one transaction under an advisory lock, so a run either seeds
 * everything or nothing. Each seed gets a clock and reproducible randomness, so the same
 * `--seed` gives the same data.
 */
import { sql } from "drizzle-orm";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database, Transaction } from "../client.ts";
import { uuidv7 } from "../uuid.ts";
import { createRandom, fillFrom, type Random, streamSeed } from "./random.ts";

/** The name of the seed runs' advisory lock; also the marker of seed code in builds. */
export const SEED_LOCK = "tingbok-seed";

export type SeedContext = {
	tx: Transaction;
	/** Numbers in [0, 1), reproducible per run seed and seed name. */
	random: Random;
	now: () => Temporal.Instant;
	/** UUIDv7s from `now` and `random`, reproducible like them. */
	uuid: () => string;
};

export type Seed = {
	/** Unique among seeds; also picks the seed's random stream. */
	name: string;
	run: (context: SeedContext) => Promise<void>;
};

export function defineSeed(seed: Seed): Seed {
	return seed;
}

export type SeedOptions = {
	/** The run seed (default 1). */
	seed?: number;
	now?: () => Temporal.Instant;
};

/** Runs `seeds` in order in one transaction; returns their names. */
export async function runSeeds(
	db: Database,
	seeds: readonly Seed[],
	{ seed = 1, now = () => Temporal.Now.instant() }: SeedOptions = {},
): Promise<string[]> {
	const names = seeds.map((entry) => entry.name);
	const duplicate = names.find((name, i) => names.indexOf(name) !== i);
	if (duplicate) throw new Error(`Two seeds are named "${duplicate}"`);
	return db.transaction(async (tx) => {
		// raw-sql: a transaction-level advisory lock, so concurrent runs take turns.
		await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${SEED_LOCK}))`);
		for (const entry of seeds) {
			const random = createRandom(streamSeed(seed, entry.name));
			await entry.run({
				tx,
				random,
				now,
				uuid: () => uuidv7(now, (bytes) => fillFrom(random, bytes)),
			});
		}
		return names;
	});
}

/** Reads `--seed <n>` (a non-negative integer) from command-line arguments; default 1. */
export function parseSeedArgs(args: readonly string[]): number {
	const at = args.indexOf("--seed");
	if (at === -1) return 1;
	const value = args[at + 1];
	if (
		value === undefined ||
		!/^\d+$/.test(value) ||
		Number(value) > 0xffffffff
	) {
		throw new Error("--seed needs a whole number from 0 to 4294967295");
	}
	return Number(value);
}
