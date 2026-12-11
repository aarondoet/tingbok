import { redirect } from "@sveltejs/kit";
import { attachmentPolicy } from "#lib/server/attachments/index.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import type { PageServerLoad } from "./$types";

/** The attachment limits (`core:attachment.manage`, admins only): the size and the allowed media types. */
export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:attachment.manage", undefined, locals);
	const { maxBytes, mimeTypes } = await attachmentPolicy(db());
	return {
		maxMegabytes: Math.ceil(maxBytes / (1024 * 1024)),
		mimeTypes: mimeTypes.join("\n"),
		saved: url.searchParams.get("saved") === "1",
	};
};
