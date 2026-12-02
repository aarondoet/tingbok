import type { Handle, ServerInit } from "@sveltejs/kit/hooks";
import { sequence } from "@sveltejs/kit/hooks";
import { registerUpgradeHandler } from "../server/upgrade.ts";
import { handleUpgrade } from "#lib/server/collab/upgrade.ts";
import { handleLocale, provideRequestContext } from "#lib/server/i18n.ts";
import { startDatabase } from "#lib/server/db/index.ts";
import { startup } from "#lib/server/startup.ts";

export const init: ServerInit = async () => {
	await startDatabase(startup());
	provideRequestContext();
	registerUpgradeHandler(handleUpgrade);
};

/** Request handling. The locale strategy runs after the session is loaded (authentication). */
export const handle: Handle = sequence(handleLocale);
