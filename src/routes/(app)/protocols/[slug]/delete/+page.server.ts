import { error, redirect } from "@sveltejs/kit";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import { dateTextOf } from "#lib/server/protocols/list.ts";
import type { PageServerLoad } from "./$types";

/**
 * The confirmation page of deleting a protocol (`core:protocol.delete`), for the page's button without
 * JavaScript. It shows the type and the date, no text. A protocol that is being published cannot be deleted.
 */
export const load: PageServerLoad = async ({ locals, url, params }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	const row = await db().query.protocol.findFirst({
		columns: {
			id: true,
			slug: true,
			typeId: true,
			status: true,
			version: true,
			startsAtLocal: true,
			dateOnly: true,
		},
		where: { slug: params.slug },
		with: { type: { columns: { name: true } } },
	});
	if (!row) error(404);
	const frozen = row.status === "publishing" || row.status === "published";
	await requirePermission(
		"core:protocol.delete",
		{ kind: "protocol", id: row.id, typeId: row.typeId, published: frozen },
		locals,
	);
	return {
		id: row.id,
		slug: row.slug,
		version: row.version,
		typeName: row.type.name,
		date: dateTextOf(row),
		publishing: row.status === "publishing",
	};
};
