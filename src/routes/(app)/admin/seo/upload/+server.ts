import { redirect } from "@sveltejs/kit";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { raise } from "#lib/server/errors.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import {
	assetDeps,
	ImageRefusedError,
	SettingsConflictError,
	uploadFavicon,
	uploadShareImage,
} from "#lib/server/seo/index.ts";
import { MAX_IMAGE_BYTES } from "#lib/seo/settings.ts";
import type { RequestHandler } from "./$types";

/**
 * Uploads the share image or the favicon (`core:seo.manage`, admins): a multipart form with `part`
 * (`image` or `favicon`) and `file`. Files do not travel through remote functions. The answer is a
 * redirect back to the settings page, with `saved=1` or the reason the file was refused.
 */
export const POST: RequestHandler = async (event) => {
	const { locals, request, url } = event;
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	await requirePermission("core:seo.manage", undefined, locals);
	// The form's overhead is small; a larger body is refused before it is read.
	if (
		Number(request.headers.get("content-length") ?? 0) >
		MAX_IMAGE_BYTES + 64 * 1024
	) {
		redirect(303, "/admin/seo?error=too-large");
	}
	const form = await request.formData();
	const file = form.get("file");
	const part = form.get("part");
	if (!(file instanceof File) || (part !== "image" && part !== "favicon")) {
		raise("invalid-input");
	}
	const change = {
		actor: { kind: "user" as const, id: locals.user.id },
		request: auditRequestOf(event),
	};
	const bytes = new Uint8Array(await file.arrayBuffer());
	try {
		await (part === "image" ? uploadShareImage : uploadFavicon)(
			assetDeps(),
			bytes,
			change,
		);
	} catch (error) {
		if (error instanceof ImageRefusedError) {
			redirect(303, `/admin/seo?error=${error.reason}`);
		}
		if (error instanceof SettingsConflictError) {
			redirect(303, "/admin/seo?error=changed");
		}
		throw error;
	}
	redirect(303, "/admin/seo?saved=1");
};
