/*
 * The name under which a change travels between the instances and under which listeners are kept: the topic with its
 * params in one canonical text, so that the same params always give the same key.
 */
import type { LiveParams } from "../plugin/live.ts";

/** The most characters a key may have. The bus carries it, and so does a frame from the browser. */
export const LIVE_KEY_LIMIT = 1000;

const PLAIN = new Set(["string", "number", "boolean"]);

/** The key of a topic with these params; `undefined` for params that are not a few plain values. */
export function liveKey(topic: string, params: unknown): string | undefined {
	if (typeof params !== "object" || params === null || Array.isArray(params)) {
		return undefined;
	}
	const entries = Object.entries(params as LiveParams)
		.filter(([, value]) => value !== undefined)
		.sort(([a], [b]) => (a < b ? -1 : 1));
	if (entries.some(([, value]) => !PLAIN.has(typeof value))) return undefined;
	const key = JSON.stringify([topic, entries]);
	return key.length > LIVE_KEY_LIMIT ? undefined : key;
}
