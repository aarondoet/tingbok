import { defineClient } from "@tingbok/plugin-sdk";
import AiText from "./AiText.svelte";
import CheckButton from "./CheckButton.svelte";
import NoticeWidget from "./NoticeWidget.svelte";
import Panel from "./Panel.svelte";
import ServicesAdmin from "./ServicesAdmin.svelte";
import TypeSettings from "./TypeSettings.svelte";
import { BLOCK_LANG, NOTICE_WIDGET } from "./types.ts";

export default defineClient(({ ui }) => {
	ui.render(BLOCK_LANG, AiText, { view: AiText });
	ui.slot(`block.actions:${BLOCK_LANG}`, CheckButton);
	ui.settingsPanel("admin", ServicesAdmin);
	ui.settingWidget(NOTICE_WIDGET, NoticeWidget);
	// Below the attendance, which is short and used more often.
	ui.slot("protocol.sidebar", Panel, { order: 60 });
	ui.slot("type.form.section", TypeSettings, { order: 80 });
});
