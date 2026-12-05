/** Class lists several components share, so focus rings and control frames look the same everywhere. */

/** The visible focus ring of every interactive element. */
export const focusRing =
	"focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600";

/** Text-like controls (inputs, selects, text areas): compact, taller for touch, red when invalid. */
export const controlFrame = `min-h-control w-full rounded border border-control bg-surface px-2 text-sm text-fg placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-danger-700 dark:aria-invalid:border-danger-400 pointer-coarse:min-h-touch pointer-coarse:px-2.5 ${focusRing}`;

/**
 * Places a popover below its anchor (CSS anchor positioning), flipping above or to the other side
 * when there is no room. `anchor` is the `anchor-name` of the element it belongs to.
 */
export function anchoredBelow(anchor: string): string {
	return `position-anchor: ${anchor}; inset: auto; margin: 0; margin-block-start: 2px; position-area: block-end span-inline-end; position-try-fallbacks: flip-block, flip-inline;`;
}

/** The frame of popovers and menus. */
export const layerFrame =
	"rounded border border-control bg-surface p-1.5 text-sm text-fg shadow-md motion-safe:[&:popover-open]:animate-fade-in";
