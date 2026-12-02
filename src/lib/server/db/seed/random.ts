/**
 * Reproducible randomness for seeds: mulberry32, a small 32-bit generator (not for anything
 * security-related). Each seed gets its own stream derived from the run's seed number and the
 * seed's name, so adding a seed does not change what the others generate.
 */

export type Random = () => number;

/** A generator of numbers in [0, 1) that repeats for the same `seed`. */
export function createRandom(seed: number): Random {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = state;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** The stream seed of one named seed in a run (FNV-1a of the name, mixed with the run's seed). */
export function streamSeed(runSeed: number, name: string): number {
	let hash = 0x811c9dc5;
	for (const char of name) {
		hash ^= char.codePointAt(0)!;
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash ^ Math.imul(runSeed, 0x9e3779b1)) >>> 0;
}

/** Fills `bytes` from `random`, for reproducible UUIDs. */
export function fillFrom(random: Random, bytes: Uint8Array): void {
	for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(random() * 256);
}
