import { redirect } from "@sveltejs/kit";
import { resolve } from "$app/paths";
import { auditPage, parseAuditQuery } from "#lib/server/audit/query.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import type { PageServerLoad } from "./$types";

/** `path` with the parameters that are set, or as it is without any. */
function withQuery(path: string, params: URLSearchParams): string {
	const text = params.toString();
	return text ? `${path}?${text}` : path;
}

/**
 * The audit viewer (`core:audit.read`, admins only). The filters, the page position and the open
 * entry are query parameters, so the page works without JavaScript; only the drawer needs it.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:audit.read", undefined, locals);
	const query = parseAuditQuery(url.searchParams);
	const zone = await getTimezone();
	const { entries, older, selected } = await auditPage(db(), query, zone);

	// The filter stays in every link; the page position and the open entry are added per link.
	const filters = new URLSearchParams(url.searchParams);
	filters.delete("before");
	filters.delete("entry");
	const list = resolve("/(app)/admin/audit");
	const olderParams = new URLSearchParams(filters);
	if (older !== undefined) olderParams.set("before", String(older));
	// Closing the drawer keeps the page it was opened on.
	const closeParams = new URLSearchParams(url.searchParams);
	closeParams.delete("entry");
	const detailParams = (id: string) => {
		const params = new URLSearchParams(url.searchParams);
		params.set("entry", id);
		return params;
	};

	return {
		values: {
			actor: query.actor,
			action: query.action,
			target: query.target,
			from: query.from.toString(),
			to: query.to.toString(),
		},
		entries: entries.map((entry) => ({
			id: entry.id,
			seq: entry.seq,
			at: entry.at,
			actorKind: entry.actorKind,
			actorId: entry.actorId,
			action: entry.action,
			targetKind: entry.targetKind,
			targetId: entry.targetId,
			href: withQuery(list, detailParams(entry.id)),
		})),
		selected: selected
			? {
					seq: selected.seq,
					at: selected.at,
					actorKind: selected.actorKind,
					actorId: selected.actorId,
					action: selected.action,
					targetKind: selected.targetKind,
					targetId: selected.targetId,
					metadata: selected.metadata,
					ip: selected.ip,
					userAgent: selected.userAgent,
					requestId: selected.requestId,
					prevHash: selected.prevHash,
					hash: selected.hash,
				}
			: undefined,
		links: {
			newest: withQuery(list, filters),
			clear: list,
			older: older === undefined ? undefined : withQuery(list, olderParams),
			export: withQuery(resolve("/(app)/admin/audit/export"), filters),
			close: withQuery(list, closeParams),
		},
	};
};
