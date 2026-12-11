/*
 * The reconnect schedule of a protocol's room (P5-10): exponential, from 0.5 s doubling up to a 30 s
 * cap, with full jitter so that many editors do not reconnect at the same instant.
 */
export const BACKOFF = { initialMs: 500, maxMs: 30_000 } as const;

/**
 * The delay before the retry number `attempt` (counted from 0), for `random`, a uniform number in
 * [0, 1). The delay is in [0, cap) for the cap of that attempt.
 */
export function backoffDelay(attempt: number, random: number): number {
	const cap = Math.min(BACKOFF.maxMs, BACKOFF.initialMs * 2 ** attempt);
	return Math.floor(random * cap);
}
