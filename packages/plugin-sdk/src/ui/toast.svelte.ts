/**
 * Short notifications ("Saved", "Could not publish"), shown by `ToastRegion` (placed once in the
 * root layout) and announced to screen readers. Information and success disappear after a while,
 * which waits while the pointer or the focus is on them; errors stay until closed. Browser only:
 * on the server `toast()` does nothing, so no request's toast reaches another.
 */

export type ToastKind = "info" | "success" | "error";

export type Toast = { id: number; kind: ToastKind; text: string };

/** The toasts on screen, oldest first. */
export const toasts: Toast[] = $state([]);

/** How long information and success stay, in milliseconds. */
export const TOAST_DURATION = 6000;

let next = 0;
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- timers, never rendered
const timers = new Map<number, ReturnType<typeof setTimeout>>();
let paused = false;

function schedule(toast: Toast) {
	if (toast.kind === "error" || paused) return;
	timers.set(
		toast.id,
		setTimeout(() => dismiss(toast.id), TOAST_DURATION),
	);
}

/** Shows a notification; `text` comes from a message. Returns its id (for `dismiss`). */
export function toast(text: string, kind: ToastKind = "info"): number {
	const id = next++;
	if (typeof document === "undefined") return id;
	const entry = { id, kind, text };
	toasts.push(entry);
	schedule(entry);
	return id;
}

export function dismiss(id: number): void {
	clearTimeout(timers.get(id));
	timers.delete(id);
	const index = toasts.findIndex((entry) => entry.id === id);
	if (index !== -1) toasts.splice(index, 1);
}

/** Stops the countdowns while someone reads or operates the toasts. */
export function pauseToasts(): void {
	paused = true;
	for (const timer of timers.values()) clearTimeout(timer);
	timers.clear();
}

/** Starts the countdowns again, each from the beginning. */
export function resumeToasts(): void {
	paused = false;
	for (const entry of toasts) schedule(entry);
}
