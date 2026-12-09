/*
 * The seeds of the bridge's fuzz test, split into shards so that Vitest runs them in parallel
 * workers: shard `n` of `FUZZ_SHARDS` (8) runs the seeds `s` from 1 to `FUZZ_RUNS` with
 * `(s - 1) % FUZZ_SHARDS === n - 1`. `FUZZ_RUNS` is 500 by default (the run of `npm test`); the nightly
 * job sets 10 000 (`npm run test:fuzz`). `FUZZ_SEED=<seed>` replays one seed instead.
 */
import { describe, expect, it } from "vitest";
import { runSeed } from "./harness.ts";

export const FUZZ_SHARDS = 8;
const DEFAULT_RUNS = 500;
const BATCH = 125;

/** Declares the tests of one shard (1 to `FUZZ_SHARDS`). */
export function fuzzShard(shard: number): void {
	const runs = Number(process.env.FUZZ_RUNS ?? DEFAULT_RUNS);
	const seeds: number[] = [];
	for (let seed = shard; seed <= runs; seed += FUZZ_SHARDS) {
		seeds.push(seed);
	}
	const replay = process.env.FUZZ_SEED;
	describe(`bridge convergence, shard ${shard} of ${FUZZ_SHARDS}`, () => {
		if (replay !== undefined) {
			const seed = Number(replay);
			if (seeds.includes(seed)) {
				it(`replays seed ${seed}`, () => {
					expect(() => runSeed(seed)).not.toThrow();
				});
			}
			return;
		}
		for (let start = 0; start < seeds.length; start += BATCH) {
			const batch = seeds.slice(start, start + BATCH);
			it(`converges for seeds ${batch.at(0)} to ${batch.at(-1)}`, () => {
				for (const seed of batch) {
					runSeed(seed);
				}
			}, 120_000);
		}
	});
}
