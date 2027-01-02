import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";

const Downloads = lazy(() => import("./Downloads.svelte"));

export default defineClient(({ ui }) => {
	ui.slot("protocol.downloads", Downloads);
});
