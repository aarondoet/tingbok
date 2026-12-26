import { defineClient } from "@tingbok/plugin-sdk";
import AttendancePanel from "./AttendancePanel.svelte";
import { m } from "./i18n.gen.js";
import StatisticsPage from "./StatisticsPage.svelte";
import TypeSettings from "./TypeSettings.svelte";

// The panel sits in every protocol's sidebar; the statistics page is served under /x/builtin/attendance/…
export default defineClient(({ ui }) => {
	ui.slot("protocol.sidebar", AttendancePanel, { order: 10 });
	ui.slot("type.form.section", TypeSettings, { order: 10 });
	ui.route("/statistics", StatisticsPage, { title: m.page_statistics_title });
});
