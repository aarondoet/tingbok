import { defineClient } from "@tingbok/plugin-sdk";
import { DECISION_ALIAS, MOTION_LANG } from "./block.ts";
import { m } from "./i18n.gen.js";
import MotionCard from "./MotionCard.svelte";
import MotionCategories from "./MotionCategories.svelte";
import MotionPage from "./MotionPage.svelte";
import MotionsPage from "./MotionsPage.svelte";
import MotionTypeSettings from "./MotionTypeSettings.svelte";
import MotionView from "./MotionView.svelte";
import PrintMotion from "./PrintMotion.svelte";
import SharedMotion from "./SharedMotion.svelte";
import VoteBar from "./VoteBar.svelte";

// The pages are served under /x/builtin/motions/…; any segment is a motion's number.
export default defineClient(({ ui }) => {
	ui.route("/", MotionsPage, { title: m.page_list_title });
	ui.route("/:id", MotionPage, { title: m.page_motion_title });
	ui.navItem({ label: m.nav_motions, href: "/x/builtin/motions", order: 31 });
	for (const lang of [MOTION_LANG, DECISION_ALIAS]) {
		ui.render(lang, MotionCard, { view: MotionView });
		ui.slot(`block.actions:${lang}`, PrintMotion);
	}
	ui.slot("type.form.section", MotionTypeSettings, { order: 40 });
	ui.settingsPanel("admin", MotionCategories);
	return { MotionCard: SharedMotion, VoteBar };
});
