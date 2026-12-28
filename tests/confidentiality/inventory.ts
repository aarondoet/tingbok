/**
 * The route inventory: every route file, page load and remote function of the
 * application, with what it returns about protocols. The test in `inventory.test.ts` fails CI when a
 * route is added without an entry here, or an entry names a file that is gone, so a new read path is a
 * decision someone writes down.
 *
 * - `returns` is `none` (no protocol data), `metadata` (facts such as whether a protocol exists, never
 *   text), `text` (document text: only `readProtocolText` may produce it, or a test-only route), or
 *   `plugin` (plugin code; each plugin is checked by its own tests and by the conformance suite).
 * - `gate` says what keeps internal text from a reader without internal read.
 */
export type RouteEntry = {
	returns: "none" | "metadata" | "text" | "plugin";
	gate: string;
};

const NO_PROTOCOL_DATA: RouteEntry = {
	returns: "none",
	gate: "no protocol data",
};

const TEST_ROUTE: RouteEntry = {
	returns: "text",
	gate: "test builds only (`__TEST_ROUTES__`); the harness reads the raw collaboration log",
};

/** Keys are the paths of the files, relative to the repository root. */
export const ROUTE_INVENTORY: Record<string, RouteEntry> = {
	"src/lib/remote/api-keys.remote.ts": {
		returns: "none",
		gate: "core:token.manage on every function; the keys hold no protocol data, and a key's scopes only widen what it may read through the policy",
	},
	"src/lib/remote/attachments.remote.ts": {
		returns: "metadata",
		gate: "core:attachment.upload on the protocol's type to remove an attachment, core:attachment.manage (admin) for the limits; the forms redirect and carry no text",
	},
	"src/lib/remote/audit.remote.ts": NO_PROTOCOL_DATA,
	"src/lib/remote/webhooks.remote.ts": {
		returns: "metadata",
		gate: "core:webhook.manage on every function; endpoints hold addresses and event names, deliveries hold event metadata and links (payloads are built from metadata, never document text or internal titles), and the rotate form returns a new secret once",
	},
	"src/lib/remote/templates.remote.ts": {
		returns: "none",
		gate: "core:template.manage (admin); the preview renders a fixed sample text, never a protocol",
	},
	"src/lib/remote/export.remote.ts": {
		returns: "none",
		gate: "core:instance.export (admin) on every function; the names of the kinds of data and the states of exports, never their contents",
	},
	"src/lib/remote/history.remote.ts": {
		returns: "metadata",
		gate: "core:protocol.edit on the protocol; the forms redirect to the history page and carry no text",
	},
	"src/lib/remote/layout.remote.ts": NO_PROTOCOL_DATA,
	"src/lib/remote/locale.remote.ts": NO_PROTOCOL_DATA,
	"src/lib/remote/meeting-types.remote.ts": {
		returns: "metadata",
		gate: "core:meeting-type.admin and .manage per function; a deletion with protocols is refused, its reply never shows text",
	},
	"src/lib/remote/plugin-actions.remote.ts": {
		returns: "plugin",
		gate: "dispatches to plugin actions, each with its own permission and schema",
	},
	"src/lib/remote/plugins.remote.ts": NO_PROTOCOL_DATA,
	"src/lib/remote/protocols.remote.ts": {
		returns: "metadata",
		gate: "core:protocol.create on the meeting type, core:protocol.edit, .publish, .unpublish or .delete on the protocol; every reply redirects and carries no text",
	},
	"src/lib/remote/session.remote.ts": NO_PROTOCOL_DATA,
	"src/lib/remote/seo.remote.ts": {
		returns: "metadata",
		gate: "core:protocol.indexing on the protocol's type for the protocol choice, core:seo.manage (admin) for the site settings and images; the forms redirect and carry no text",
	},
	"src/routes/(app)/admin/seo/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/seo/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/seo/upload/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/favicon.ico/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/icons/[file]/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/og-image/[file]/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/robots.txt/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/sitemap.xml/+server.ts": {
		returns: "metadata",
		gate: "public by design and public-safe by construction: absolute URLs of published protocols of types with anonymous read whose indexing decision is index, and their publish times; never titles, text or attachment names",
	},
	"src/routes/sitemaps/protocols-[n].xml/+server.ts": {
		returns: "metadata",
		gate: "the same sources as sitemap.xml: type short name, slug and publish time of published, anonymously readable, indexable protocols",
	},
	"src/routes/sitemaps/[ns]/[name]/[file]/+server.ts": {
		returns: "plugin",
		gate: "a plugin's sitemap source of the plugin's own public pages (paths under /p/x/<ns>/<name>/, validated); core drops entries whose indexing decision is noindex",
	},
	"src/routes/+layout.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/account/sessions/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/account/sessions/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/attachments/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/attachments/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/api-keys/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/api-keys/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/templates/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/templates/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/templates/[id]/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/templates/[id]/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/templates/[id]/assets/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/webhooks/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/webhooks/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/export/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/export/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/export/[id]/download/+server.ts": {
		returns: "text",
		gate: "core:instance.export (admin); the finished export of all data, internal text included by design (ADR 0073), read as the system through readProtocolText; one download, audited",
	},
	"src/routes/(app)/admin/audit/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/audit/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/audit/export/+server.ts": {
		returns: "metadata",
		gate: "core:audit.read (admin); audit entries hold identifiers and actions, not text",
	},
	"src/routes/(app)/admin/permissions/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/permissions/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/plugins/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/admin/plugins/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/confirm/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/confirm/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/login/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/login/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/meeting-types/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/meeting-types/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/meeting-types/[id]/+page.server.ts": {
		returns: "metadata",
		gate: "core:meeting-type.manage of the type; whether a protocol exists, never its text",
	},
	"src/routes/(app)/meeting-types/[id]/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/meeting-types/new/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/meeting-types/new/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/protocols/+page.ts": {
		returns: "metadata",
		gate: "passes the server load's data through unchanged (its filter is the core:protocol.read filter of the reader)",
	},
	"src/routes/(app)/+page.server.ts": {
		returns: "metadata",
		gate: "the core:protocol.read filter of the reader: slugs, dates, types and statuses, never text; nothing for a visitor who is not signed in",
	},
	"src/routes/(app)/protocols/+page.server.ts": {
		returns: "metadata",
		gate: "the core:protocol.read filter of the reader: slugs, dates, types and statuses, never text",
	},
	"src/routes/(app)/protocols/[slug]/+page.ts": {
		returns: "text",
		gate: "passes the server load's data through unchanged; the text comes from readProtocolText in +page.server.ts",
	},
	"src/routes/(app)/protocols/[slug]/+page.server.ts": {
		returns: "text",
		gate: "readProtocolText: the public version unless the reader has core:protocol.read-internal; the internal version is never requested without it. The editors' lint also gets the dates of the other protocols of the type the reader may read (metadata, for the date-ambiguity rule; `sameDateProtocols`). The plugins' badges (`protocolBadges`, ADR 0070) are metadata the plugins answer for the reader; a badge links another protocol only when the reader holds core:protocol.read on it, with its public label (type name and date)",
	},
	"src/routes/(app)/protocols/[slug]/delete/+page.ts": {
		returns: "metadata",
		gate: "passes the server load's data through unchanged: the type name and the date",
	},
	"src/routes/(app)/protocols/[slug]/delete/+page.server.ts": {
		returns: "metadata",
		gate: "core:protocol.delete on the protocol's type; the type name, the date and the slug, never text",
	},
	"src/routes/(app)/protocols/[slug]/history/+page.ts": {
		returns: "text",
		gate: "passes the server load's data through unchanged; the text comes from the history readers in +page.server.ts",
	},
	"src/routes/(app)/protocols/[slug]/history/+page.server.ts": {
		returns: "text",
		gate: "listVersions, readVersion and compareVersions: each answers 403 without core:history.read (internal level), so a public reader never receives a version, a diff or an author",
	},
	"src/routes/(app)/protocols/[slug]/blocks/[ref]/export.pdf/+server.ts": {
		returns: "text",
		gate: "`readProtocolText` with the public version only (a block export is public by rule); core:protocol.read, 403 or 401 without it",
	},
	"src/routes/(app)/protocols/[slug]/export.pdf/+server.ts": {
		returns: "text",
		gate: "`readProtocolText` with the requested version; `version=internal` needs core:protocol.read-internal (403), the default is public; a stored export is served for its own version only",
	},
	"src/routes/(app)/protocols/[slug]/export.zip/+server.ts": {
		returns: "text",
		gate: "`readProtocolText` with the requested version; `version=internal` needs core:protocol.read-internal (403), the default is public; the public ZIP holds the public attachments only and its manifest does not name internal ones",
	},
	"src/routes/(app)/protocols/[slug]/attachments/+server.ts": {
		returns: "metadata",
		gate: "core:attachment.upload on the protocol's type; the reply names the stored attachment and carries no text",
	},
	"src/routes/(app)/protocols/[slug]/attachments/[name]/+server.ts": {
		returns: "metadata",
		gate: "mayDownload: an internal attachment needs core:protocol.read-internal, a public one core:protocol.read (anonymous readers only on published protocols of types with anonymous read); anyone else gets the 404 of a missing attachment",
	},
	"src/routes/p/[type]/[slug]/+page.ts": {
		returns: "text",
		gate: "passes the server load's data through unchanged; the text comes from readProtocolText in +page.server.ts",
	},
	"src/routes/p/[type]/[slug]/+page.server.ts": {
		returns: "text",
		gate: "readProtocolText as the anonymous actor with the public version, for every reader: only a published protocol of a type with anonymous read, anything else is a 404; the data holds the title, the slug and the outline of the public text, and the plugins' badges as the anonymous actor gets them (`protocolBadges`: a linked protocol only when it is published and the anonymous actor may read it, with its public label)",
	},
	"src/routes/p/[type]/[slug]/export.pdf/+server.ts": {
		returns: "text",
		gate: "findPublicProtocol (published, anonymous read, matching type) and then pdfResponse as the anonymous actor with the public version, whoever is signed in; anything else is a 404",
	},
	"src/routes/(app)/protocols/new/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/protocols/new/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/no-groups/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/no-groups/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/settings/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/settings/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/x/[ns]/[name]/[...path]/+page.ts": {
		returns: "plugin",
		gate: "client pages of plugins; no protocol text is served here by the host",
	},
	"src/routes/api/v1/[...path]/+server.ts": {
		returns: "text",
		gate: "the core operations read protocol text through readProtocolText with the caller's actor (src/lib/server/api/operations.ts): the public version unless the caller may read internal parts, a 403 for the internal version without it, and a visitor sees only published protocols of open types; the agenda is read from the same text, and attachment metadata lists internal attachments only to a reader of internal text; the confidentiality suite covers the path",
	},
	"src/routes/(app)/docs/+layout.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/api/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/api/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/[page]/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/[page]/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/plugins/[ns]/[name]/[[page]]/+page.server.ts":
		NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/plugins/[ns]/[name]/[[page]]/+page.ts":
		NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/search/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/search/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/docs/index.json/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/api/v1/plugins/[...path]/+server.ts": {
		returns: "plugin",
		gate: "dispatches to plugin routes; the host adds no protocol data",
	},
	"src/routes/auth/confirm/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/auth/sign-in/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/auth/sign-out/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/healthz/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/metrics/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(app)/x/[ns]/[name]/[...path]/+page.server.ts": {
		returns: "plugin",
		gate: "the app's plugin pages: the page's data is its declared action's output, run under that action's permission and schema (src/lib/plugin-runtime/pages.ts); the host adds no protocol data",
	},
	"src/routes/p/x/[ns]/[name]/[...path]/+page.server.ts": {
		returns: "plugin",
		gate: "public plugin pages; plugins read protocols through ctx.protocols and filter for anonymous readers",
	},
	"src/routes/p/x/[ns]/[name]/[...path]/+page.ts": {
		returns: "plugin",
		gate: "public plugin pages; see the page's server load",
	},
	"src/routes/readyz/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/+layout.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/dev/components/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/access/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/auth/whoami.remote.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/confirm/confirm.remote.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/form/form.remote.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/front-matter/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/temporal/temporal.remote.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/auth/+page.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/bus/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/meetings/+server.ts": {
		returns: "none",
		gate: "test builds only (`__TEST_ROUTES__`); compiles the protocol named in the request and writes a meeting type's settings, and answers only the compile status",
	},
	"src/routes/(test)/test/api-keys/+server.ts": {
		returns: "none",
		gate: "test builds only (`__TEST_ROUTES__`); creates, verifies and revokes keys for the named user and answers the outcome, no protocol data",
	},
	"src/routes/(test)/test/confidential/+server.ts": {
		returns: "metadata",
		gate: "test builds only (`__TEST_ROUTES__`); seeds a protocol through the real services and answers its ids and public path, never its text; the matrix calls it at every level",
	},
	"src/routes/(test)/test/collab/+server.ts": TEST_ROUTE,
	"src/routes/(test)/test/agenda-lock/+server.ts": {
		returns: "none",
		gate: "test builds only (`__TEST_ROUTES__`); sets the agenda lock of the protocol named in the request and answers only that id",
	},
	"src/routes/(test)/test/editor-protocol/+server.ts": {
		returns: "metadata",
		gate: "test builds only (`__TEST_ROUTES__`); answers the id of a new protocol and grants its group access",
	},
	"src/routes/(test)/test/editor/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/folds/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/visual/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/error/[status]/+page.server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/lint/+server.ts": {
		returns: "none",
		gate: "lints the request's own text; no stored protocol is read",
	},
	"src/routes/(test)/test/mail/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/outbox/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/plugin-db/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/plugin-pages/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/ratelimit/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/retention/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/settings/+server.ts": NO_PROTOCOL_DATA,
	"src/routes/(test)/test/temporal/+page.ts": NO_PROTOCOL_DATA,
};
