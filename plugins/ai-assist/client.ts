import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { BLOCK_LANG, NOTICE_WIDGET } from "./types.ts";

const AiText = lazy(() => import("./AiText.svelte"));
const CheckButton = lazy(() => import("./CheckButton.svelte"));
const NoticeWidget = lazy(() => import("./NoticeWidget.svelte"));
const Panel = lazy(() => import("./Panel.svelte"));
const ServicesAdmin = lazy(() => import("./ServicesAdmin.svelte"));
const TypeSettings = lazy(() => import("./TypeSettings.svelte"));

export default defineClient(({ ui }) => {
	ui.render(BLOCK_LANG, AiText, { view: AiText });
	ui.slot(`block.actions:${BLOCK_LANG}`, CheckButton);
	ui.settingsPanel("admin", ServicesAdmin);
	ui.settingWidget(NOTICE_WIDGET, NoticeWidget);
	// Below the attendance, which is short and used more often.
	ui.slot("protocol.sidebar", Panel, { order: 60 });
	ui.slot("type.form.section", TypeSettings, { order: 80 });
});
