import { runtimeFor } from "#lib/plugin-runtime/client/load.ts";
import type { PageLoad } from "./$types";

/** The title of the public page, from the plugin that registered it. */
export const load: PageLoad = async ({ data, parent }) => {
	const { plugins } = await parent();
	return { ...data, title: runtimeFor(plugins).match(data.segments)?.title };
};
