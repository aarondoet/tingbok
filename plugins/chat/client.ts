import { defineClient } from "@tingbok/plugin-sdk";
import ChannelWidget from "./ChannelWidget.svelte";
import ChatAdmin from "./ChatAdmin.svelte";
import TypeSettings from "./TypeSettings.svelte";
import { CHANNEL_WIDGET } from "./types.ts";

export default defineClient(({ ui }) => {
	ui.settingsPanel("admin", ChatAdmin);
	ui.slot("type.form.section", TypeSettings, { order: 65 });
	ui.settingWidget(CHANNEL_WIDGET, ChannelWidget);
});
