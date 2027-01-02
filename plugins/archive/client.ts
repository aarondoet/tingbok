import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";

const ArchiveAdmin = lazy(() => import("./ArchiveAdmin.svelte"));
const Panel = lazy(() => import("./Panel.svelte"));
const TypeSettings = lazy(() => import("./TypeSettings.svelte"));

export default defineClient(({ ui }) => {
	ui.settingsPanel("admin", ArchiveAdmin);
	// Below the approval and the signatures, which come first.
	ui.slot("protocol.view.footer", Panel, { order: 30 });
	ui.slot("type.form.section", TypeSettings, { order: 75 });
});
