import { AttachmentLimits } from "#lib/attachments.ts";
import { DEFAULT_UPLOAD_POLICY } from "../storage/stage.ts";
import {
	defineInstanceSetting,
	readInstanceSetting,
	type Executor,
} from "../db/instance-settings.ts";
import type { UploadPolicy } from "../storage/stage.ts";

/** The admin setting `attachments`: the size limit and the allowed media types (defaults: Q7). */
export const attachmentSetting = defineInstanceSetting(
	"attachments",
	AttachmentLimits,
	{
		maxBytes: DEFAULT_UPLOAD_POLICY.maxBytes,
		mimeTypes: [...DEFAULT_UPLOAD_POLICY.mimeTypes],
	},
);

/** The upload policy in force: the stored setting, or the defaults. */
export async function attachmentPolicy(
	db: Executor,
): Promise<UploadPolicy & { version: number }> {
	const { value, version } = await readInstanceSetting(db, attachmentSetting);
	return { ...value, version };
}
