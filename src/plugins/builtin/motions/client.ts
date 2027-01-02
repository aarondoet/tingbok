import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { DECISION_ALIAS, MOTION_LANG } from "./lang.ts";
import { m } from "./i18n.gen.js";

const MotionCard = lazy(() => import("./MotionCard.svelte"));
const MotionCategories = lazy(() => import("./MotionCategories.svelte"));
const MotionPage = lazy(() => import("./MotionPage.svelte"));
const MotionsPage = lazy(() => import("./MotionsPage.svelte"));
const MotionTypeSettings = lazy(() => import("./MotionTypeSettings.svelte"));
const MotionView = lazy(() => import("./MotionView.svelte"));
const PrintMotion = lazy(() => import("./PrintMotion.svelte"));
const SharedMotion = lazy(() => import("./SharedMotion.svelte"));
const VoteBar = lazy(() => import("./VoteBar.svelte"));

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
