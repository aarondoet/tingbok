import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";

const JoinPage = lazy(() => import("./JoinPage.svelte"));
const RoomPanel = lazy(() => import("./RoomPanel.svelte"));
const TypeSettings = lazy(() => import("./TypeSettings.svelte"));

export default defineClient(({ ui }) => {
	ui.route("/join", JoinPage, { title: m.heading });
	ui.slot("protocol.sidebar", RoomPanel, { order: 15 });
	ui.slot("type.form.section", TypeSettings, { order: 50 });
});
