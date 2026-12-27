/*
 * The ballots of a protocol in the browser. The server says when one changed (`ctx.live`) and the page asks again. It
 * also asks now and then by itself: rarely, for the turnout of a secret ballot, of which the server says nothing,
 * and more often while the live connection is down. It stops once the protocol takes no more changes, and while
 * nobody looks at the page.
 */
import { useLive } from "@tingbok/plugin-sdk/client";
import type { Overview } from "./actions.ts";

/** How long until the next question, while a ballot is open and while one may open. */
const WAIT_MS = {
	connected: { open: 15_000, idle: 60_000 },
	alone: { open: 3000, idle: 10_000 },
};

/** Call it while a component initialises. Without `initial` it asks at once. */
export function watchBallots(
	protocolId: () => string,
	ask: () => Promise<Overview>,
	initial?: Overview,
) {
	let answer = $state.raw(initial);
	let failed = $state(false);
	let turn = $state(0);

	async function refresh() {
		try {
			answer = await ask();
			failed = false;
		} catch {
			failed = true;
		}
	}

	const all = useLive(
		"tingbok:ballots/protocol",
		() => (answer?.readsAll ? { protocolId: protocolId() } : undefined),
		refresh,
	);
	const own = useLive(
		"tingbok:ballots/voter",
		() =>
			answer?.readsAll === false && answer.personId !== undefined
				? { personId: answer.personId }
				: undefined,
		refresh,
	);

	const wait = $derived.by(() => {
		const times =
			all.connected || own.connected ? WAIT_MS.connected : WAIT_MS.alone;
		if (answer?.ballots.some((ballot) => ballot.state === "open")) {
			return times.open;
		}
		return answer === undefined || answer.live ? times.idle : undefined;
	});

	$effect(() => {
		if (initial === undefined) void refresh();
	});
	$effect(() => {
		void turn;
		if (wait === undefined) return;
		const timer = setTimeout(async () => {
			if (document.visibilityState === "visible") await refresh();
			turn += 1;
		}, wait);
		return () => clearTimeout(timer);
	});

	return {
		get answer() {
			return answer;
		},
		/** The last request got no answer; the ballots shown may be out of date. */
		get failed() {
			return failed;
		},
		refresh,
	};
}
