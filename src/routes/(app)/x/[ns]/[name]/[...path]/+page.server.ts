import {
	activePluginIds,
	registrations,
	runInPluginTransaction,
} from "#lib/plugin-runtime/instance.ts";
import { loadPageData, pathOfPage } from "#lib/plugin-runtime/pages.ts";
import { db } from "#lib/server/db/index.ts";
import { clientAddressOf } from "#lib/server/client-address.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import { resourceRefsOf } from "#lib/server/permissions/resources.ts";
import type { PageServerLoad } from "./$types";

/** The data of a plugin's page in the app, loaded on the server so that the page works without JavaScript. */
export const load: PageServerLoad = async ({
	params,
	locals,
	url,
	getClientAddress,
}) => {
	const pageData = await loadPageData({
		plugin: `${params.ns}:${params.name}` as never,
		path: pathOfPage(params.path),
		search: url.searchParams,
		active: activePluginIds(),
		registrations,
		transact: runInPluginTransaction,
		actor: actorOf(locals),
		policy: await requestPolicy(locals),
		clientAddress: clientAddressOf(getClientAddress),
		...resourceRefsOf(db),
	});
	return { pageData };
};
