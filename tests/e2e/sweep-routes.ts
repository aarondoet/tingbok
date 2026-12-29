import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

/*
 * The pages of the accessibility sweep (`sweep.test.ts`): every page of the app and of the built-in plugins.
 * `tests/tooling/sweep-routes.test.ts` fails when a page is missing here, so a new page joins the sweep.
 */

/** The data the pages show, made once per worker by `sweep.test.ts`. */
export type SweepData = {
	typeId: string;
	typeShortName: string;
	/** A draft with a todo, a motion, an internal part and an attachment. */
	draft: string;
	/** A published protocol of the same type, which anonymous visitors may read. */
	published: string;
	todo: string;
	motion: string;
	/** The id of a PDF template. */
	template: string;
};

export type SweepPage = {
	name: string;
	path: string | ((data: SweepData) => string);
	/** Read as a visitor who is not signed in. Otherwise an administrator reads it. */
	anonymous?: true;
	/** One of the pages that work without JavaScript: swept in the no-js project as well. */
	noJs?: true;
	/** The HTTP status, when it is not 200. */
	status?: number;
	/** Brings the page into the state to check (with JavaScript only). */
	prepare?: (page: Page) => Promise<void>;
};

/** Waits for the collaboration connection and shows every pane of the editor. */
async function openEveryPane(page: Page): Promise<void> {
	await page.locator("select.pane-bar-item").selectOption("all");
	await expect(page.locator(".visual-editor-host")).toBeVisible();
	await expect(page.locator(".source-editor-host")).toBeVisible();
	await expect(page.locator(".preview-pane")).toBeVisible();
	await expect(page.locator(".source-fold-toggle").first()).toBeVisible();
}

const APP = "src/routes/(app)";

/** The pages by the route file that serves them. */
export const ROUTE_PAGES: Record<string, readonly SweepPage[]> = {
	"src/routes/+error.svelte": [
		{
			name: "the page of an address that does not exist",
			path: "/no-such-page",
			status: 404,
			anonymous: true,
			noJs: true,
		},
	],
	[`${APP}/+page.svelte`]: [
		{ name: "the dashboard", path: "/", noJs: true },
		{
			name: "the dashboard of a visitor",
			path: "/",
			anonymous: true,
			noJs: true,
		},
	],
	[`${APP}/login/+page.svelte`]: [
		{ name: "the login page", path: "/login", anonymous: true, noJs: true },
	],
	[`${APP}/no-groups/+page.svelte`]: [
		{ name: "the page without groups", path: "/no-groups", noJs: true },
	],
	[`${APP}/confirm/+page.svelte`]: [
		{
			name: "the page for signing in again",
			path: "/confirm?redirect=%2Fsettings&error=not-fresh",
			noJs: true,
		},
	],
	[`${APP}/settings/+page.svelte`]: [
		{ name: "the settings", path: "/settings", noJs: true },
	],
	[`${APP}/account/sessions/+page.svelte`]: [
		{ name: "the sessions", path: "/account/sessions" },
	],
	[`${APP}/protocols/+page.svelte`]: [
		{ name: "the protocol list", path: "/protocols", noJs: true },
	],
	[`${APP}/protocols/new/+page.svelte`]: [
		{ name: "the new protocol page", path: "/protocols/new" },
	],
	[`${APP}/protocols/[slug]/+page.svelte`]: [
		{
			name: "a draft, in the editors and as text",
			path: ({ draft }) => `/protocols/${draft}`,
			noJs: true,
			prepare: openEveryPane,
		},
		{
			name: "the public version of a draft",
			path: ({ draft }) => `/protocols/${draft}?version=public`,
			noJs: true,
			prepare: openEveryPane,
		},
		{
			name: "a published protocol in the app",
			path: ({ published }) => `/protocols/${published}`,
			noJs: true,
		},
	],
	[`${APP}/protocols/[slug]/delete/+page.svelte`]: [
		{
			name: "the confirmation page of deleting a protocol",
			path: ({ draft }) => `/protocols/${draft}/delete`,
			noJs: true,
		},
	],
	[`${APP}/protocols/[slug]/history/+page.svelte`]: [
		{
			name: "the history of a protocol",
			path: ({ draft }) => `/protocols/${draft}/history`,
			noJs: true,
		},
	],
	[`${APP}/meeting-types/+page.svelte`]: [
		{ name: "the meeting types", path: "/meeting-types" },
	],
	[`${APP}/meeting-types/new/+page.svelte`]: [
		{ name: "the new meeting type page", path: "/meeting-types/new" },
	],
	[`${APP}/meeting-types/[id]/+page.svelte`]: [
		{
			name: "the settings of a meeting type",
			path: ({ typeId }) => `/meeting-types/${typeId}`,
		},
	],
	[`${APP}/admin/api-keys/+page.svelte`]: [
		{ name: "the API keys", path: "/admin/api-keys" },
	],
	[`${APP}/admin/attachments/+page.svelte`]: [
		{ name: "the attachment settings", path: "/admin/attachments" },
	],
	[`${APP}/admin/audit/+page.svelte`]: [
		{ name: "the audit log", path: "/admin/audit" },
	],
	[`${APP}/admin/export/+page.svelte`]: [
		{ name: "the data export", path: "/admin/export" },
	],
	[`${APP}/admin/permissions/+page.svelte`]: [
		{ name: "the permissions overview", path: "/admin/permissions" },
	],
	[`${APP}/admin/plugins/+page.svelte`]: [
		{ name: "the plugin administration", path: "/admin/plugins" },
	],
	[`${APP}/admin/seo/+page.svelte`]: [
		{ name: "the search engine settings", path: "/admin/seo" },
	],
	[`${APP}/admin/templates/+page.svelte`]: [
		{ name: "the PDF templates", path: "/admin/templates" },
	],
	[`${APP}/admin/templates/[id]/+page.svelte`]: [
		{
			name: "a PDF template",
			path: ({ template }) => `/admin/templates/${template}`,
		},
	],
	[`${APP}/admin/webhooks/+page.svelte`]: [
		{ name: "the webhooks", path: "/admin/webhooks" },
	],
	[`${APP}/docs/+page.svelte`]: [
		{
			name: "the documentation",
			path: "/docs",
			anonymous: true,
			noJs: true,
		},
	],
	[`${APP}/docs/[page]/+page.svelte`]: [
		"accessibility",
		"cheat-sheet",
		"diagnostics",
		"editors",
		"getting-started",
		"plugin-development",
	].map((page) => ({
		name: `the documentation page ${page}`,
		path: `/docs/${page}`,
		anonymous: true,
		noJs: true,
	})),
	[`${APP}/docs/api/+page.svelte`]: [
		{
			name: "the API reference",
			path: "/docs/api",
			anonymous: true,
			noJs: true,
		},
	],
	[`${APP}/docs/search/+page.svelte`]: [
		{
			name: "the search results of the documentation",
			path: "/docs/search?q=webhook",
			anonymous: true,
			noJs: true,
		},
	],
	[`${APP}/docs/plugins/[ns]/[name]/[[page]]/+page.svelte`]: [
		{
			name: "the guide of a plugin",
			path: "/docs/plugins/builtin/todos",
			anonymous: true,
			noJs: true,
		},
	],
	"src/routes/p/[type]/[slug]/+page.svelte": [
		{
			name: "the public page of a protocol",
			path: ({ typeShortName, published }) =>
				`/p/${typeShortName}/${published}`,
			anonymous: true,
			noJs: true,
		},
	],
	"src/routes/p/x/[ns]/[name]/[...path]/+page.svelte": [
		{
			name: "a public plugin page",
			path: "/p/x/fixture/sample/hello",
			anonymous: true,
			noJs: true,
		},
		{
			name: "the public search",
			path: "/p/x/builtin/search?q=shed",
			anonymous: true,
			noJs: true,
		},
	],
	// The plugins' own pages are in PLUGIN_PAGES; this is the route itself.
	[`${APP}/x/[ns]/[name]/[...path]/+page.svelte`]: [
		{ name: "a plugin page", path: "/x/fixture/sample/private" },
	],
	"src/routes/(test)/dev/components/+page.svelte": [
		{ name: "the component gallery", path: "/dev/components" },
	],
};

/** The pages of the built-in plugins, by `<plugin> <route>` as the plugin's client entry registers them. */
export const PLUGIN_PAGES: Record<string, readonly SweepPage[]> = {
	"attendance /statistics": [
		{
			name: "the attendance statistics",
			path: "/x/builtin/attendance/statistics",
		},
	],
	"calendar /events": [
		{ name: "the events of a user", path: "/x/builtin/calendar/events" },
	],
	"calendar /reply": [
		{
			name: "an invitation behind a link that leads nowhere",
			path: "/p/x/builtin/calendar/reply?token=none",
			anonymous: true,
			noJs: true,
		},
	],
	"motions /": [{ name: "the motions", path: "/x/builtin/motions" }],
	"motions /:id": [
		{
			name: "a motion",
			path: ({ motion }) => `/x/builtin/motions/${motion}`,
		},
	],
	"people /": [{ name: "the people", path: "/x/builtin/people" }],
	"people /groups": [
		{ name: "the groups of people", path: "/x/builtin/people/groups" },
	],
	// The printer is off in this suite: `printer-link.test.ts` sweeps its page on an instance of its own.
	"printer /jobs": [],
	"retention /": [{ name: "the retention", path: "/x/builtin/retention" }],
	"search /": [
		{
			name: "the search",
			path: "/x/builtin/search?q=shed",
			noJs: true,
		},
		{
			name: "the search with the filters of one kind",
			path: "/x/builtin/search?q=shed&kind=builtin%3Atodos%2Ftodo",
			noJs: true,
		},
	],
	"todos /": [{ name: "the reader's todos", path: "/x/builtin/todos" }],
	"todos /all": [{ name: "all todos", path: "/x/builtin/todos/all" }],
	"todos /:id": [
		{ name: "a todo", path: ({ todo }) => `/x/builtin/todos/${todo}` },
	],
};
