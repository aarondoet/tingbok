import { defineClient } from "@tingbok/plugin-sdk";
import JobsPage from "./JobsPage.svelte";
import { m } from "./i18n.gen.js";
import PrintButton from "./PrintButton.svelte";
import PrinterAdmin from "./PrinterAdmin.svelte";

// The button sits in every protocol's toolbar; the jobs page is served under /x/builtin/printer/jobs and its
// navigation link shows while the user may print (the server answers `jobs`).
export default defineClient(({ ui, availability }) => {
	ui.slot("protocol.toolbar", PrintButton, { order: 10 });
	ui.route("/jobs", JobsPage, { title: m.jobs_title });
	ui.navItem({
		label: m.jobs_title,
		href: "/x/builtin/printer/jobs",
		order: 50,
		when: availability("jobs"),
	});
	ui.settingsPanel("admin", PrinterAdmin);
});
