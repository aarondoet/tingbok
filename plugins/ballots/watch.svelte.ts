/*
 * The ballots of a protocol in the browser, asked again every few seconds: quickly while a ballot is open, rarely
 * while one may open, and not at all once the protocol takes no more changes. A page nobody looks at does not ask.
 */
import type { Overview } from "./actions.ts";

const OPEN_MS = 3000;
const IDLE_MS = 10_000;

/** Call it while a component initialises. Without `initial` it asks at once. */
export function watchBallots(ask: () => Promise<Overview>, initial?: Overview) {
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

	const wait = $derived(
		answer === undefined
			? IDLE_MS
			: answer.ballots.some((ballot) => ballot.state === "open")
				? OPEN_MS
				: answer.live
					? IDLE_MS
					: undefined,
	);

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
