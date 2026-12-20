import { error } from "@sveltejs/kit";
import { docsLibrary } from "#lib/server/docs/index.ts";
import type { PageServerLoad } from "./$types";

/** A page of core's documentation, in the reader's language when it is written in it. */
export const load: PageServerLoad = ({ params, locals }) => {
	const doc = docsLibrary().page(`/docs/${params.page}`, locals.i18n.locale);
	if (doc === undefined) error(404);
	return { doc };
};
