import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";
import { LIST_PAGE } from "./paths.ts";
import { BLOCK_LANG } from "./types.ts";

const DraftPage = lazy(() => import("./DraftPage.svelte"));
const KindsSection = lazy(() => import("./KindsSection.svelte"));
const ListPage = lazy(() => import("./ListPage.svelte"));
const RecordBlock = lazy(() => import("./RecordBlock.svelte"));
const ResolutionPage = lazy(() => import("./ResolutionPage.svelte"));
const VotePage = lazy(() => import("./VotePage.svelte"));

export default defineClient(({ ui, availability }) => {
	ui.route("/", ListPage, { title: m.heading });
	ui.route("/resolution", ResolutionPage, { title: m.heading_one });
	ui.route("/edit", DraftPage, { title: m.draft_heading });
	// What a personal link opens, without signing in.
	ui.route("/vote", VotePage, { title: m.heading_one, public: true });
	ui.navItem({
		label: m.heading,
		href: LIST_PAGE,
		order: 45,
		when: availability("used"),
	});
	ui.slot("type.form.section", KindsSection, { order: 60 });
	// The block shows what was written, so the same component serves in the editor and where the minutes are read.
	ui.render(BLOCK_LANG, RecordBlock, { view: RecordBlock });
});
