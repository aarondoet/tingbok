/** Attachments of protocols: the instance's dependencies and the service. Import from here. */
import { Temporal } from "#lib/time/temporal.ts";
import { hookEngine } from "../../plugin-runtime/instance.ts";
import { db } from "../db/index.ts";
import { config } from "../startup.ts";
import { storage } from "../storage/index.ts";
import type { AttachmentDeps } from "./service.ts";

export * from "./service.ts";
export { attachmentPolicy, attachmentSetting } from "./settings.ts";

/** The dependencies of this instance: its database, its storage and the clock. */
export function attachmentDeps(): AttachmentDeps {
	const clock = () => Temporal.Now.instant();
	return {
		hooks: hookEngine.core,
		clock,
		files: {
			database: db(),
			storage: storage(),
			pendingGraceSeconds: config().storage.pendingGraceSeconds,
			clock,
		},
	};
}
