import { error } from "@sveltejs/kit";
import { docsLibrary } from "#lib/server/docs/index.ts";
import type { PageServerLoad } from "./$types";

/** A page of the guide of a plugin that runs; the guide of a disabled plugin is not found. */
export const load: PageServerLoad = ({ params, locals }) => {
	const { ns, name, page } = params;
	const path = `/docs/plugins/${ns}/${name}${page === undefined ? "" : `/${page}`}`;
	const doc = docsLibrary().page(path, locals.i18n.locale);
	if (doc === undefined) error(404);
	return { doc };
};
