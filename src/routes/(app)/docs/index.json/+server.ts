import { json } from "@sveltejs/kit";
import { canonicalLocale, DEFAULT_LOCALE } from "#lib/i18n/locales.ts";
import { docsLibrary } from "#lib/server/docs/index.ts";
import type { RequestHandler } from "./$types";

/**
 * The search index of the documentation in a language (`?locale=de`), which the search field loads when it is
 * first used. Public, like the pages.
 */
export const GET: RequestHandler = ({ url }) =>
	json(
		docsLibrary().searchIndex(
			canonicalLocale(url.searchParams.get("locale") ?? "") ?? DEFAULT_LOCALE,
		),
	);
