import { defineClient } from "@tingbok/plugin-sdk";
import Downloads from "./Downloads.svelte";

export default defineClient(({ ui }) => {
	ui.slot("protocol.downloads", Downloads);
});
