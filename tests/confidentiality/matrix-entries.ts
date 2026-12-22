/**
 * The routes of the inventory (`inventory.ts`) that return protocol data, grouped as the confidentiality
 * matrix (`tests/e2e/confidentiality-matrix.test.ts`) calls them. The matrix must call every entry at each
 * reader level and find no internal marker in what a reader without internal access receives. The
 * inventory test fails when an entry that returns text, metadata or plugin data is in none of these lists
 * and in no exemption, so a new read path cannot skip the matrix.
 */

/** Routes that return document text. */
export const TEXT_ENTRIES: readonly string[] = [
	"src/routes/p/[type]/[slug]/+page.ts",
	"src/routes/p/[type]/[slug]/+page.server.ts",
	"src/routes/p/[type]/[slug]/export.pdf/+server.ts",
	"src/routes/(app)/protocols/[slug]/+page.ts",
	"src/routes/(app)/protocols/[slug]/+page.server.ts",
	"src/routes/(app)/protocols/[slug]/history/+page.ts",
	"src/routes/(app)/protocols/[slug]/history/+page.server.ts",
	"src/routes/(app)/protocols/[slug]/blocks/[ref]/export.pdf/+server.ts",
	"src/routes/(app)/protocols/[slug]/export.pdf/+server.ts",
	"src/routes/api/v1/[...path]/+server.ts",
];

/** Routes that return facts about protocols, never text: lists, sitemaps, attachments and metadata pages. */
export const METADATA_ENTRIES: readonly string[] = [
	"src/routes/sitemap.xml/+server.ts",
	"src/routes/sitemaps/protocols-[n].xml/+server.ts",
	"src/routes/(app)/admin/audit/export/+server.ts",
	"src/routes/(app)/meeting-types/[id]/+page.server.ts",
	"src/routes/(app)/protocols/+page.ts",
	"src/routes/(app)/protocols/+page.server.ts",
	"src/routes/(app)/+page.server.ts",
	"src/routes/(app)/protocols/[slug]/attachments/+server.ts",
	"src/routes/(app)/protocols/[slug]/attachments/[name]/+server.ts",
	"src/routes/(test)/test/editor-protocol/+server.ts",
	"src/routes/(test)/test/confidential/+server.ts",
];

/** Routes that plugins answer: their API, their pages and their sitemaps. */
export const PLUGIN_ENTRIES: readonly string[] = [
	"src/routes/api/v1/plugins/[...path]/+server.ts",
	"src/routes/p/x/[ns]/[name]/[...path]/+page.ts",
	"src/routes/p/x/[ns]/[name]/[...path]/+page.server.ts",
	"src/routes/(app)/x/[ns]/[name]/[...path]/+page.ts",
	"src/routes/(app)/x/[ns]/[name]/[...path]/+page.server.ts",
	"src/routes/sitemaps/[ns]/[name]/[file]/+server.ts",
];

/**
 * Remote function files that the browser calls on a page load. A file is covered when a page of the level
 * calls one of the functions it exports; the matrix reads those names from the file itself.
 */
export const REMOTE_ENTRIES: readonly string[] = [
	"src/lib/remote/plugin-actions.remote.ts",
];

/**
 * Entries that return protocol data but are not called by the matrix, with the reason and the test that
 * covers them. An exempt entry must still say how it is gated (`inventory.ts`).
 */
export const EXEMPT_ENTRIES: Readonly<
	Record<string, { readonly reason: string; readonly test: string }>
> = {
	"src/routes/(test)/test/collab/+server.ts": {
		reason:
			"test builds only: returns the raw collaboration document for the collaboration harness, by design",
		test: "tests/multi-instance/collab-attribution.test.ts",
	},
	"src/lib/remote/attachments.remote.ts": {
		reason:
			"a form (remove) and an admin setting: no page load calls them, and the matrix does not submit forms; the answers are redirects or the limits",
		test: "src/lib/server/attachments/service.test.ts",
	},
	"src/lib/remote/webhooks.remote.ts": {
		reason:
			"admin forms and commands only: no page load calls them, and the matrix does not submit forms; the payloads are built from metadata",
		test: "src/lib/remote/webhooks.integration.test.ts",
	},
	"src/lib/remote/history.remote.ts": {
		reason:
			"forms on the history page only: no page load calls them, and the matrix does not submit forms; the forms redirect and carry no text",
		test: "src/lib/remote/history.integration.test.ts",
	},
	"src/lib/remote/meeting-types.remote.ts": {
		reason:
			"admin forms and commands only: no page load calls them, and the matrix does not submit forms; a refused deletion never shows text",
		test: "src/lib/remote/meeting-types.integration.test.ts",
	},
	"src/lib/remote/protocols.remote.ts": {
		reason:
			"editor forms and commands (create, start, compile, publish): no page load calls them, and the matrix does not submit forms; the replies carry ids and states",
		test: "src/lib/remote/protocols.integration.test.ts",
	},
	"src/lib/remote/seo.remote.ts": {
		reason:
			"admin forms only: no page load calls them, and the matrix does not submit forms; the replies carry indexing settings",
		test: "src/lib/remote/seo.integration.test.ts",
	},
};
