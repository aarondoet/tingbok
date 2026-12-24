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
	"src/routes/(app)/protocols/[slug]/export.zip/+server.ts",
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
	"src/routes/(app)/protocols/[slug]/delete/+page.ts",
	"src/routes/(app)/protocols/[slug]/delete/+page.server.ts",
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
 * Remote function files that the matrix's browser runs do not call (they are forms and commands, which only a
 * user's action submits), each with the integration test that calls every export as each reader level. The
 * inventory test checks that the test exists and imports the file.
 */
export const INTEGRATION_ENTRIES: Readonly<Record<string, string>> = {
	"src/lib/remote/attachments.remote.ts":
		"tests/confidentiality/remote-functions.integration.test.ts",
	"src/lib/remote/history.remote.ts":
		"tests/confidentiality/remote-functions.integration.test.ts",
	"src/lib/remote/meeting-types.remote.ts":
		"tests/confidentiality/remote-functions.integration.test.ts",
	"src/lib/remote/protocols.remote.ts":
		"tests/confidentiality/remote-functions.integration.test.ts",
	"src/lib/remote/seo.remote.ts":
		"tests/confidentiality/remote-functions.integration.test.ts",
	"src/lib/remote/webhooks.remote.ts":
		"tests/confidentiality/remote-functions.integration.test.ts",
};

/**
 * Entries that return protocol data but are neither called by the matrix nor covered by an integration test,
 * with the reason and the test that covers them. The collaboration test route returns the raw document of a
 * room by design: it exists only in test builds, and the collaboration tests cover it.
 */
export const EXEMPT_ENTRIES: Readonly<
	Record<string, { readonly reason: string; readonly test: string }>
> = {
	"src/routes/(test)/test/collab/+server.ts": {
		reason:
			"test builds only: returns the raw collaboration document for the collaboration harness, by design",
		test: "tests/multi-instance/collab-attribution.test.ts",
	},
	"src/routes/(app)/admin/export/[id]/download/+server.ts": {
		reason:
			"a POST for admins that uses the export up and holds all data, internal text included, by design; everyone else is refused",
		test: "src/lib/server/export/export.integration.test.ts",
	},
};
