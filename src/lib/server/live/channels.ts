/**
 * The listeners of this instance, by what they listen to. A change reaches every instance over the bus; each tells its
 * own listeners, after asking the plugin again whether they may know. Which pages listen is known only here, and only
 * matters here: a page that reconnects says again what it listens to.
 */
import type { LiveLimits } from "./limits.ts";
import type { Reader, Readers, Subject, Verdict } from "./readers.ts";

export type Listener = {
	reader: Reader;
	changed(): void;
	refused(reason: Exclude<Verdict, "allowed">): void;
};

type Channel = {
	subject: Subject;
	listeners: Set<Listener>;
	/** The listeners are being told; `again` asks for another round, for a change that came meanwhile. */
	telling: boolean;
	again: boolean;
};

export type Channels = {
	/**
	 * Adds a listener once the plugin allows it; `wanted` says whether it still is by then. False when it was not
	 * added; it has been told why, unless nobody wants it any more.
	 */
	join(
		listener: Listener,
		topic: string,
		params: unknown,
		wanted: () => boolean,
	): Promise<boolean>;
	leave(listener: Listener): void;
	/** Something changed: tells the listeners of this key. */
	changed(key: string): Promise<void>;
	/** Messages may have been lost: tells every listener. */
	allChanged(): Promise<void>;
};

export function createChannels(
	readers: Readers,
	{ checksAtOnce }: Pick<LiveLimits, "checksAtOnce">,
): Channels {
	const channels = new Map<string, Channel>();
	const joined = new Map<Listener, Channel>();

	/** One round: each reader is asked for once, however many pages they have open; so are all visitors together. */
	async function tell({ subject, listeners }: Channel): Promise<void> {
		const waiting = [...Map.groupBy(listeners, ({ reader }) => reader)];
		const worker = async () => {
			for (let next = waiting.pop(); next; next = waiting.pop()) {
				const [reader, pages] = next;
				const verdict = await readers.ask(reader, subject);
				for (const page of pages) {
					// It may have left while the plugin was asked.
					if (!listeners.has(page)) continue;
					if (verdict === "allowed") page.changed();
					else page.refused(verdict);
				}
			}
		};
		await Promise.all(Array.from({ length: checksAtOnce }, worker));
	}

	async function changed(key: string): Promise<void> {
		const channel = channels.get(key);
		if (channel === undefined) return;
		channel.again = true;
		if (channel.telling) return;
		channel.telling = true;
		while (channel.again) {
			channel.again = false;
			await tell(channel);
		}
		channel.telling = false;
	}

	return {
		async join(listener, topic, params, wanted) {
			const subject = readers.subjectOf(topic, params);
			const verdict =
				subject === undefined
					? "denied"
					: await readers.ask(listener.reader, subject);
			if (!wanted()) return false;
			if (subject === undefined || verdict !== "allowed") {
				listener.refused(verdict as Exclude<Verdict, "allowed">);
				return false;
			}
			const channel = channels.get(subject.key) ?? {
				subject,
				listeners: new Set(),
				telling: false,
				again: false,
			};
			channels.set(subject.key, channel);
			channel.listeners.add(listener);
			joined.set(listener, channel);
			return true;
		},
		leave(listener) {
			const channel = joined.get(listener);
			if (channel === undefined) return;
			joined.delete(listener);
			channel.listeners.delete(listener);
			if (channel.listeners.size === 0) channels.delete(channel.subject.key);
		},
		changed,
		async allChanged() {
			await Promise.all([...channels.keys()].map(changed));
		},
	};
}
