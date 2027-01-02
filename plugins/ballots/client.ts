import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";
import { forgetBallot } from "./papers.ts";

const VoteBox = lazy(() => import("./VoteBox.svelte"));
const VoteOnMotion = lazy(() => import("./VoteOnMotion.svelte"));
const VotesPage = lazy(() => import("./VotesPage.svelte"));
const VotesPanel = lazy(() => import("./VotesPanel.svelte"));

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
