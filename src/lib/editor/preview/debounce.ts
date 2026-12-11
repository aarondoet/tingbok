/*
 * A debounce for the preview's render (SPEC 7.4: 150 ms). It is a client-side UI delay that holds no
 * shared state; the timers are injected so tests run without real time.
 *
 * Pure apart from the timers it is given.
 */

/** The timers the debounce uses: the browser's by default, a fake one in tests. */
export interface Timers {
	set(callback: () => void, ms: number): unknown;
	clear(handle: unknown): void;
}

/** The browser's timers. */
const BROWSER_TIMERS: Timers = {
	set: (callback, ms) => setTimeout(callback, ms),
	clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** The preview's render delay, in milliseconds (SPEC 7.4). */
export const PREVIEW_DELAY_MS = 150;

/**
 * A function that runs `callback` once, `ms` after the last call. `cancel` drops a pending call (a
 * component that is destroyed must not render afterwards).
 */
export function debounce(
	callback: () => void,
	ms: number,
	timers: Timers = BROWSER_TIMERS,
): { call(): void; cancel(): void } {
	let handle: unknown;
	return {
		call() {
			if (handle !== undefined) timers.clear(handle);
			handle = timers.set(() => {
				handle = undefined;
				callback();
			}, ms);
		},
		cancel() {
			if (handle !== undefined) timers.clear(handle);
			handle = undefined;
		},
	};
}
