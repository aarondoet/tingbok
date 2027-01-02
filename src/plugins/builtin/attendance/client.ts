import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";

const AttendancePanel = lazy(() => import("./AttendancePanel.svelte"));
const StatisticsPage = lazy(() => import("./StatisticsPage.svelte"));
const TypeSettings = lazy(() => import("./TypeSettings.svelte"));

// The panel sits in every protocol's sidebar; the statistics page is served under /x/builtin/attendance/…
export default defineClient(({ ui }) => {
	ui.slot("protocol.sidebar", AttendancePanel, { order: 10 });
	ui.slot("type.form.section", TypeSettings, { order: 10 });
	ui.route("/statistics", StatisticsPage, { title: m.page_statistics_title });
});
