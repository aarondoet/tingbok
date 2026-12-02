/** Class lists several components share, so focus rings and control frames look the same everywhere. */

/** The visible focus ring of every interactive element. */
export const focusRing =
	"focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600";

/** Text-like controls (inputs, selects, text areas): compact, taller for touch, red when invalid. */
export const controlFrame = `min-h-control w-full rounded border border-control bg-surface px-1.5 text-sm text-fg placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-danger-700 dark:aria-invalid:border-danger-400 pointer-coarse:min-h-touch pointer-coarse:px-2 ${focusRing}`;
