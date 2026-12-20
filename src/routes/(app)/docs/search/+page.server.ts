import { searchDocs } from "#lib/docs/search.ts";
import { docsLibrary } from "#lib/server/docs/index.ts";
import type { PageServerLoad } from "./$types";

/** The longest query that is searched for; the field allows no more. */
const MAX_QUERY = 200;

/** The search results as a page, for readers without JavaScript and for links to a search. */
export const load: PageServerLoad = ({ url, locals }) => {
	const query = (url.searchParams.get("q") ?? "").slice(0, MAX_QUERY);
	return {
		query,
		hits: searchDocs(docsLibrary().searchIndex(locals.i18n.locale), query),
	};
};
