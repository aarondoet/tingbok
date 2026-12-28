import { defineClient } from "@tingbok/plugin-sdk";
import DraftPage from "./DraftPage.svelte";
import { m } from "./i18n.gen.js";
import KindsSection from "./KindsSection.svelte";
import ListPage from "./ListPage.svelte";
import { LIST_PAGE } from "./paths.ts";
import RecordBlock from "./RecordBlock.svelte";
import ResolutionPage from "./ResolutionPage.svelte";
import { BLOCK_LANG } from "./types.ts";
import VotePage from "./VotePage.svelte";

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
