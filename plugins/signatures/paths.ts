/* The addresses of the plugin's pages and downloads. */
import type { Version } from "./types.ts";

const PAGES = "/x/tingbok/signatures";
const ROUTES = "/api/v1/plugins/tingbok/signatures";

const query = (values: Record<string, string>) =>
	new URLSearchParams(values).toString();

/** The protocols whoever is signed in can sign. */
export const LIST_PAGE = PAGES;

/** Where a protocol is read and signed: its page in the app, at the panel of the signatures. */
export const PANEL_ID = "signatures";
export const protocolPage = (slug: string): string =>
	`/protocols/${encodeURIComponent(slug)}#${PANEL_ID}`;

/** Who signed a protocol, for everybody who may read it, also without an account. */
export const detailsPage = (slug: string): string =>
	`/p${PAGES}/protocol?${query({ slug })}`;

/** The root certificate that signatures with certificates are checked with. */
export const ROOT_PATH = `${ROUTES}/root.pem`;

/** The signed copy of a protocol. */
export const signedPath = (slug: string, version: Version): string =>
	`${ROUTES}/protocols/${encodeURIComponent(slug)}/signed.pdf${version === "public" ? "" : `?${query({ version })}`}`;

/** The published file that is signed: the app's own download. */
export const publishedPath = (slug: string, version: Version): string =>
	`/protocols/${encodeURIComponent(slug)}/export.pdf${version === "public" ? "" : `?${query({ version })}`}`;
