/*
 * `useLive`: a component learns that something changed, and asks again through its action (ADR 0086). Call it while
 * the component initialises. Outside a host nothing ever changes.
 */
import { getContext } from "svelte";
import type { LiveParams, PluginLiveTopics } from "../plugin/live.ts";
import { type ClientAccess, RUNTIME_CONTEXT } from "./runtime.ts";

/**
 * The longest wait before `onchange` runs. Each page waits a random part of it, so that all the pages that heard of a
 * change do not ask at the same moment.
 */
export const LIVE_SPREAD_MS = 1000;

export interface LiveUpdates {
	/**
	 * Whether changes arrive now. While they do not, ask now and then instead; also ask rarely while they do, if
	 * the page must not miss a change.
	 */
	readonly connected: boolean;
}

/**
 * Runs `onchange` soon after something changed: whenever a plugin calls `ctx.live.notify` for this topic with these
 * params, and each time the page begins to listen, also after a lost connection. Changes that come together run it
 * once, it never runs twice at the same time, and it waits while nobody looks at the page.
 *
 * `topic` is the full name, `<plugin id>/<topic>`. `params` may be a function that reads reactive state; while it
 * answers `undefined` the component does not listen.
 */
export function useLive<Topic extends keyof PluginLiveTopics & string>(
	topic: Topic,
	params: PluginLiveTopics[Topic] | (() => PluginLiveTopics[Topic] | undefined),
	onchange: () => unknown,
): LiveUpdates {
	const source = getContext<ClientAccess | undefined>(RUNTIME_CONTEXT)?.live;
	let connected = $state(false);
	// As text, so that equal params in a new object do not start over.
	const wanted = $derived(
		JSON.stringify(
			typeof params === "function" ? (params as () => unknown)() : params,
		),
	);

	$effect(() => {
		if (source === undefined || wanted === undefined) return;
		const changes = collect(onchange);
		const stop = source.follow(topic, JSON.parse(wanted) as LiveParams, {
			changed: changes.add,
			connected: (value) => {
				connected = value;
			},
		});
		return () => {
			stop();
			changes.end();
			connected = false;
		};
	});

	return {
		get connected() {
			return connected;
		},
	};
}

/** Turns changes into calls of `run`: a little later, one at a time, and only while the page is visible. */
function collect(run: () => unknown) {
	/** Something changed that no call has seen yet. */
	let waiting = false;
	let running = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function next(): void {
		if (!waiting || running || timer !== undefined || document.hidden) return;
		timer = setTimeout(() => void call(), Math.random() * LIVE_SPREAD_MS);
	}
	async function call(): Promise<void> {
		timer = undefined;
		waiting = false;
		running = true;
		try {
			await run();
		} finally {
			running = false;
			next();
		}
	}
	document.addEventListener("visibilitychange", next);
	return {
		add(): void {
			waiting = true;
			next();
		},
		end(): void {
			waiting = false;
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", next);
		},
	};
}
