import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { CHANNEL_WIDGET } from "./types.ts";

const ChannelWidget = lazy(() => import("./ChannelWidget.svelte"));
const ChatAdmin = lazy(() => import("./ChatAdmin.svelte"));
const TypeSettings = lazy(() => import("./TypeSettings.svelte"));

export default defineClient(({ ui }) => {
	ui.settingsPanel("admin", ChatAdmin);
	ui.slot("type.form.section", TypeSettings, { order: 65 });
	ui.settingWidget(CHANNEL_WIDGET, ChannelWidget);
});
