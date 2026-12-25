import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import JoinPage from "./JoinPage.svelte";
import RoomPanel from "./RoomPanel.svelte";
import TypeSettings from "./TypeSettings.svelte";

export default defineClient(({ ui }) => {
	ui.route("/join", JoinPage, { title: m.heading });
	ui.slot("protocol.sidebar", RoomPanel, { order: 15 });
	ui.slot("type.form.section", TypeSettings, { order: 50 });
});
