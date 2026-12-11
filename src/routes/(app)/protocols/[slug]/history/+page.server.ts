import { error, redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import {
	compareVersions,
	CURRENT,
	listVersions,
	protocolAccessDeps,
	readVersion,
} from "#lib/server/protocol-access/index.ts";
import { actorOf, requestPolicy } from "#lib/server/permissions/request.ts";
import { dateTextOf } from "#lib/server/protocols/list.ts";
import type { PageServerLoad } from "./$types";

/**
 * A protocol's history: the timeline of its versions, one version read-only (`?version=<id>`) or the
 * diff of two (`?from=<id>&to=<id>`; `current` names the current text). Everything needs
 * `core:history.read` (a 403 otherwise); saving a named version and restoring need
 * `core:protocol.edit`, which the forms check again. Reading works without JavaScript.
 */
export const load: PageServerLoad = async ({ locals, url, params }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	const row = await db().query.protocol.findFirst({
		where: { slug: params.slug },
		with: { type: { columns: { name: true } } },
	});
	if (!row) error(404);
	const actor = actorOf(locals);
	const policy = await requestPolicy(locals);
	const deps = protocolAccessDeps();
	const frozen = row.status === "publishing" || row.status === "published";
	const canEdit =
		!frozen &&
		policy.can(actor, "core:protocol.edit", {
			kind: "protocol",
			id: row.id,
			typeId: row.typeId,
			published: frozen,
		});
	// Each reader answers 403 without `core:history.read`, and undefined for a missing protocol.
	// The protocol row exists, so the timeline is never undefined.
	const versions = (await listVersions(deps, row.id, actor))!;
	const view = url.searchParams.get("version");
	const from = url.searchParams.get("from");
	const to = url.searchParams.get("to");
	const shown = view ? await readVersion(deps, row.id, view, actor) : undefined;
	if (view && !shown) error(404);
	const diff =
		from && to
			? await compareVersions(deps, row.id, from, to, actor)
			: undefined;
	if (from && to && !diff) error(404);
	const notice = url.searchParams.get("notice");
	return {
		notice:
			notice === "named" || notice === "restored" || notice === "unchanged"
				? notice
				: undefined,
		protocolId: row.id,
		slug: row.slug,
		typeName: row.type.name,
		date: dateTextOf(row),
		canEdit,
		versions,
		current: CURRENT,
		shown: shown
			? {
					ref: view!,
					markdown: shown.markdown,
					spans: shown.spans,
					version: shown.version,
					users: shown.users,
				}
			: undefined,
		diff: diff ? { ...diff, fromRef: from!, toRef: to! } : undefined,
	};
};
