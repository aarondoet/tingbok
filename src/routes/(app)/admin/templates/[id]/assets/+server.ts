import { error, redirect } from "@sveltejs/kit";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { raise } from "#lib/server/errors.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import { addAsset, assetNameFromFile } from "#lib/server/pdf/templates.ts";
import { config } from "#lib/server/startup.ts";
import { storage } from "#lib/server/storage/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { RequestHandler } from "./$types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME = /^[a-z][a-z0-9_]{0,39}$/;

/**
 * Uploads an asset of a template (`core:template.manage`): a multipart form with `file` and an optional
 * `name` (default: the file name). It becomes a new version of the template; an asset of the same name
 * is replaced. A plain form post, so it works without JavaScript.
 */
export const POST: RequestHandler = async (event) => {
	const { locals, params, request, url } = event;
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:template.manage", undefined, locals);
	const form = await request.formData();
	const file = form.get("file");
	if (!(file instanceof File)) raise("invalid-input");
	const requested = form.get("name");
	const name =
		typeof requested === "string" && requested.trim() !== ""
			? requested.trim()
			: assetNameFromFile(file.name);
	if (!NAME.test(name)) raise("invalid-input");
	if (!UUID.test(params.id)) error(404);
	const exists = await db().query.pdfTemplate.findFirst({
		columns: { id: true },
		where: { id: params.id },
	});
	if (!exists) error(404);
	const clock = () => Temporal.Now.instant();
	await addAsset(
		{
			database: db(),
			storage: storage(),
			pendingGraceSeconds: config().storage.pendingGraceSeconds,
			clock,
		},
		{
			templateId: params.id,
			name,
			declaredMime: file.type,
			body: file.stream(),
		},
		{
			actor: { kind: "user", id: locals.user.id },
			request: auditRequestOf(event),
			clock,
		},
	);
	redirect(303, `/admin/templates/${params.id}?saved=1`);
};
