import { error, json, redirect } from "@sveltejs/kit";
import { nameFromFile } from "#lib/attachments.ts";
import { auditRequestOf } from "#lib/server/audit/log.ts";
import {
	attachmentDeps,
	attachmentPolicy,
	AttachmentRefusedError,
	uploadAttachment,
} from "#lib/server/attachments/index.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import { db } from "#lib/server/db/index.ts";
import { raise } from "#lib/server/errors.ts";
import { requirePermission } from "#lib/server/permissions/request.ts";
import type { ErrorCode } from "#lib/errors.ts";
import type { RequestHandler } from "./$types";

const REFUSALS: Record<AttachmentRefusedError["reason"], ErrorCode> = {
	"invalid-name": "attachment-invalid-name",
	"name-taken": "attachment-name-taken",
	"too-large": "attachment-too-large",
	"type-not-allowed": "attachment-type-not-allowed",
	"content-mismatch": "attachment-type-not-allowed",
};

/**
 * Uploads an attachment (`core:attachment.upload`): a multipart form with `file`, `access`
 * (`public` or `internal`, internal when missing), an optional `name` and `renameIfTaken`. The
 * limits are the admin setting. A script asking for JSON gets the attachment; a plain form post is
 * sent back to the protocol's page. A published protocol takes no new attachments.
 */
export const POST: RequestHandler = async (event) => {
	const { locals, params, request, url } = event;
	if (!locals.user) redirect(303, loginPath(`${url.pathname}${url.search}`));
	const row = await db().query.protocol.findFirst({
		columns: { id: true, typeId: true, status: true },
		where: { slug: params.slug },
	});
	if (!row) error(404);
	await requirePermission(
		"core:attachment.upload",
		{ kind: "protocol", id: row.id, typeId: row.typeId, published: false },
		locals,
	);
	if (row.status === "publishing" || row.status === "published") {
		raise("protocol-read-only");
	}
	const policy = await attachmentPolicy(db());
	// The form's overhead is small; a larger body is refused before it is read.
	const length = Number(request.headers.get("content-length") ?? 0);
	if (length > policy.maxBytes + 64 * 1024) raise("attachment-too-large");
	const form = await request.formData();
	const file = form.get("file");
	if (!(file instanceof File)) raise("invalid-input");
	const access = form.get("access") === "public" ? "public" : "internal";
	const requested = form.get("name");
	const name =
		typeof requested === "string" && requested !== ""
			? requested
			: nameFromFile(file.name);
	try {
		const attachment = await uploadAttachment(attachmentDeps(), {
			protocolId: row.id,
			typeId: row.typeId,
			name,
			access,
			declaredMime: file.type,
			body: file.stream(),
			policy,
			renameIfTaken: form.get("renameIfTaken") === "1",
			actor: { kind: "user", id: locals.user.id },
			request: auditRequestOf(event),
		});
		if (request.headers.get("accept")?.includes("application/json")) {
			return json(attachment, { status: 201 });
		}
		redirect(303, `/protocols/${encodeURIComponent(params.slug)}`);
	} catch (caught) {
		if (caught instanceof AttachmentRefusedError) {
			raise(REFUSALS[caught.reason]);
		}
		throw caught;
	}
};
