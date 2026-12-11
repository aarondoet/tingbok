/*
 * The attachment forms. The client imports these schemas for `form.preflight`, so they hold only
 * Valibot schemas and types: no server imports.
 */
import * as v from "valibot";
import { AttachmentLimits } from "#lib/attachments.ts";

/** Removes an attachment of a protocol. */
export const DeleteAttachment = v.object({
	protocolId: v.pipe(v.string(), v.uuid()),
	attachmentId: v.pipe(v.string(), v.uuid()),
});
export type DeleteAttachment = v.InferOutput<typeof DeleteAttachment>;

/** One mebibyte, the unit of the size field. */
export const MEBIBYTE = 1024 * 1024;

/**
 * The limits form: the size in mebibytes and one media type per line. The result is the stored
 * setting, so a bad value is refused with the setting's own rules.
 */
export const SaveAttachmentLimits = v.pipe(
	v.object({
		maxMegabytes: v.pipe(v.string(), v.trim(), v.regex(/^[1-9]\d{0,5}$/)),
		mimeTypes: v.pipe(v.string(), v.maxLength(20_000)),
	}),
	v.transform(({ maxMegabytes, mimeTypes }) => ({
		maxBytes: Number(maxMegabytes) * MEBIBYTE,
		mimeTypes: [
			...new Set(
				mimeTypes
					.split(/[\s,]+/)
					.map((line) => line.trim().toLowerCase())
					.filter((line) => line !== ""),
			),
		],
	})),
	AttachmentLimits,
);
export type SaveAttachmentLimits = v.InferOutput<typeof SaveAttachmentLimits>;
