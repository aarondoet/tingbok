import { error } from "@sveltejs/kit";
import { pageSegments, runtimeFor } from "#lib/plugin-runtime/client/load.ts";
import type { PageLoad } from "./$types";

/** A plugin's page inside the app frame: its path must be a page of an enabled plugin. */
export const load: PageLoad = async ({ params, parent, data }) => {
	const { plugins } = await parent();
	const segments = pageSegments(params.ns, params.name, params.path);
	const found = runtimeFor(plugins).match(segments);
	if (!found) error(404, "Not found");
	return { segments, title: found.title, pageData: data.pageData };
};
