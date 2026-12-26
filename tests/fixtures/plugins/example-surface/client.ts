import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import Marker from "./Marker.svelte";
import Tool from "./Tool.svelte";
import UserEntry from "./UserEntry.svelte";
import Widget from "./Widget.svelte";

export default defineClient(({ ui }) => {
	ui.navItem({ label: m.title, href: "/", icon: "star" });
	ui.slot("nav.main", Marker);
	ui.slot("nav.user", UserEntry);
	ui.slot("docs.sidebar", Marker);
	ui.slot("public.header", Marker);
	ui.slot("protocol.header", Marker);
	ui.slot("protocol.sidebar", Marker);
	ui.slot("protocol.toolbar", Marker);
	ui.slot("protocol.footer", Marker);
	ui.slot("protocol.view.footer", Marker);
	ui.slot("agenda.item.actions", Marker);
	ui.slot("editor.toolbar.insert", Tool);
	ui.slot("editor.toolbar.extra", Tool);
	ui.slot("type.form.section", Marker);
	ui.slot("block.actions:todos", Marker);
	ui.dashboardWidget(Marker);
	ui.settingsPanel("user", Marker);
	ui.settingsPanel("admin", Marker);
	ui.settingWidget("example-surface", Widget);
});
