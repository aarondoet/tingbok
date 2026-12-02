import type { ServerInit } from "@sveltejs/kit/hooks";
import { registerUpgradeHandler } from "../server/upgrade.ts";
import { handleUpgrade } from "#lib/server/collab/upgrade.ts";

export const init: ServerInit = () => {
	registerUpgradeHandler(handleUpgrade);
};
