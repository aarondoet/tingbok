import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import VoteOnMotion from "./VoteOnMotion.svelte";
import VotesPage from "./VotesPage.svelte";
import VotesPanel from "./VotesPanel.svelte";

export default defineClient(({ ui }) => {
	ui.route("/votes", VotesPage, { title: m.heading });
	ui.slot("protocol.sidebar", VotesPanel, { order: 12 });
	for (const lang of ["motion", "decision"]) {
		ui.slot(`block.actions:${lang}`, VoteOnMotion);
	}
});
