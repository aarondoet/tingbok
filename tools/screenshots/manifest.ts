/*
 * The important pages of the README's screenshots. Each page has one fixed theme and viewport, so a
 * run always produces the same combinations; across the pages all four combinations of light or
 * dark and phone or desktop appear. Change a page's entry to change its image. A page that is not
 * worth a picture (an empty list, a plain form) does not belong here, and a page that a later task
 * builds (published protocol, plugin administration with plugins, todos, motions) is added with it.
 */

export type Theme = "light" | "dark";
export type Viewport = "phone" | "desktop";

/** CSS pixels of a viewport; the phone image is taken at twice the density. */
export const VIEWPORTS: Record<
	Viewport,
	{ width: number; height: number; scale: number }
> = {
	phone: { width: 390, height: 844, scale: 2 },
	desktop: { width: 1280, height: 800, scale: 1 },
};

/** What a page's path may depend on: the seeded data. */
export type DemoData = {
	/** Today as `YYYY-MM-DD` (the seed's dates are relative to it). */
	today: string;
	/** The id of the demo meeting type with this short name. */
	typeId: (shortName: string) => string;
};

export type ScreenshotPage = {
	/** The file name without extension: `docs/screenshots/<id>.webp`. */
	id: string;
	/** The path to open, after signing in. */
	path: (data: DemoData) => string;
	theme: Theme;
	viewport: Viewport;
	/** A selector to shoot instead of the whole page (a component or a section). */
	selector?: string;
	/** Keep only the top of the page, this many CSS pixels high (for a page with a long empty or uninteresting end). */
	cropHeight?: number;
	/** A selector that must be visible before the shot (an editor that loads late). */
	ready?: string;
};

export const manifest: readonly ScreenshotPage[] = [
	{
		id: "dashboard",
		path: () => "/",
		theme: "light",
		viewport: "desktop",
		cropHeight: 330,
	},
	{
		id: "protocol-list",
		path: () => "/protocols",
		theme: "dark",
		viewport: "phone",
		cropHeight: 1150,
	},
	{
		id: "protocol-editor",
		path: ({ today }) => `/protocols/board-${today}`,
		theme: "dark",
		viewport: "desktop",
		ready: ".preview-heading",
		cropHeight: 800,
	},
	{
		id: "meeting-type-access",
		path: ({ typeId }) => `/meeting-types/${typeId("Board")}`,
		theme: "light",
		viewport: "desktop",
		selector: "section[aria-labelledby=access-heading] form",
	},
	{
		id: "people",
		path: () => "/x/builtin/people",
		theme: "light",
		viewport: "desktop",
		ready: "table",
		cropHeight: 365,
	},
];
