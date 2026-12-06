/**
 * How many messages this process sent and received, by channel, for `/metrics`. The counters live
 * in this process only: they describe the instance and change no behaviour, so they are not shared
 * state.
 */
import type { BusChannel } from "./types.ts";

export type BusDirection = "published" | "received";
export type BusMessageCount = {
	channel: BusChannel;
	direction: BusDirection;
	count: number;
};

const counts = new Map<string, BusMessageCount>();

export function recordBusMessage(
	channel: BusChannel,
	direction: BusDirection,
): void {
	const key = `${channel} ${direction}`;
	const entry = counts.get(key) ?? { channel, direction, count: 0 };
	entry.count += 1;
	counts.set(key, entry);
}

/** The counts so far, in a stable order. */
export function busMessageCounts(): BusMessageCount[] {
	return [...counts.values()].sort(
		(a, b) =>
			a.channel.localeCompare(b.channel) ||
			a.direction.localeCompare(b.direction),
	);
}

/** Clears the counters (tests only). */
export function resetBusStats(): void {
	counts.clear();
}
