import { defineClient } from "@tingbok/plugin-sdk";
import ArchiveAdmin from "./ArchiveAdmin.svelte";
import Panel from "./Panel.svelte";
import TypeSettings from "./TypeSettings.svelte";

export default defineClient(({ ui }) => {
	ui.settingsPanel("admin", ArchiveAdmin);
	// Below the approval and the signatures, which come first.
	ui.slot("protocol.view.footer", Panel, { order: 30 });
	ui.slot("type.form.section", TypeSettings, { order: 75 });
});
