import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import { forgetBallot } from "./papers.ts";
import VoteBox from "./VoteBox.svelte";
import VoteOnMotion from "./VoteOnMotion.svelte";
import VotesPage from "./VotesPage.svelte";
import VotesPanel from "./VotesPanel.svelte";

export default defineClient(({ ui }) => {
	ui.route("/votes", VotesPage, { title: m.heading });
	ui.slot("protocol.sidebar", VotesPanel, { order: 12 });
	for (const lang of ["motion", "decision"]) {
		ui.slot(`block.actions:${lang}`, VoteOnMotion);
	}
	return {
		VoteBox,
		forgetPapers: (ballotId: string) => forgetBallot(localStorage, ballotId),
	};
});
