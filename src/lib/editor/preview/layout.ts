/*
 * The pane layout of a protocol page (SPEC 7.1): which of the three panes (visual, source, preview) are
 * shown. The choice is a per-user setting; the names are its stored values.
 *
 * Pure: no I/O, no globals.
 */
import * as v from "valibot";

/** The layouts, in the order the switcher lists them. */
export const LAYOUTS = [
	"visual",
	"source",
	"source-preview",
	"visual-source",
	"all",
] as const;

export type Layout = (typeof LAYOUTS)[number];

/** The layout of a user who has not stored one (SPEC 7.1; decided 2026-12-11). */
export const DEFAULT_LAYOUT: Layout = "source-preview";

/** The stored value of a layout: one of the names above, nothing else. */
export const LayoutChoice = v.picklist(LAYOUTS);

/** The panes a layout shows. */
export interface Panes {
	readonly visual: boolean;
	readonly source: boolean;
	readonly preview: boolean;
}

const PANES: Record<Layout, Panes> = {
	visual: { visual: true, source: false, preview: false },
	source: { visual: false, source: true, preview: false },
	"source-preview": { visual: false, source: true, preview: true },
	"visual-source": { visual: true, source: true, preview: false },
	all: { visual: true, source: true, preview: true },
};

/** The panes a layout shows. */
export function panesOf(layout: Layout): Panes {
	return PANES[layout];
}

/** Whether a value is one of the five layouts (the switcher's values come from the DOM as strings). */
export function isLayout(value: string): value is Layout {
	return (LAYOUTS as readonly string[]).includes(value);
}
