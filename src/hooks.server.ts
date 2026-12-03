import type { Handle, ServerInit } from "@sveltejs/kit/hooks";
import { sequence } from "@sveltejs/kit/hooks";
import { registerUpgradeHandler } from "../server/upgrade.ts";
import { handleUpgrade } from "#lib/server/collab/upgrade.ts";
import { handleAuth } from "#lib/server/auth/handle.ts";
import { startAuth } from "#lib/server/auth/index.ts";
import { handleLocale, provideRequestContext } from "#lib/server/i18n.ts";
import { startDatabase } from "#lib/server/db/index.ts";
import { startPermissions } from "#lib/server/permissions/index.ts";
import { startup } from "#lib/server/startup.ts";

export const init: ServerInit = async () => {
	const config = startup();
	await startDatabase(config);
	startAuth(config);
	startPermissions(config);
	provideRequestContext();
	registerUpgradeHandler(handleUpgrade);
};

/** Request handling. The locale strategy runs after the session is loaded (authentication). */
export const handle: Handle = sequence(handleAuth, handleLocale);

/** Typed errors for invalid remote-function input; unexpected errors are logged. */
export { handleError } from "#lib/server/errors.ts";
