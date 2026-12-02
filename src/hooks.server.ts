import type { ServerInit } from "@sveltejs/kit/hooks";
import { registerUpgradeHandler } from "../server/upgrade.ts";
import { handleUpgrade } from "#lib/server/collab/upgrade.ts";
import { startup } from "#lib/server/startup.ts";

export const init: ServerInit = () => {
	startup();
	registerUpgradeHandler(handleUpgrade);
};
