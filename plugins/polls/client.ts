import { defineClient } from "@tingbok/plugin-sdk";
import AnswerPage from "./AnswerPage.svelte";
import { m } from "./i18n.gen.js";
import ListPage from "./ListPage.svelte";
import NewPage from "./NewPage.svelte";
import { LIST_PAGE } from "./paths.ts";
import PollPage from "./PollPage.svelte";

export default defineClient(({ ui, availability }) => {
	ui.route("/", ListPage, { title: m.heading });
	ui.route("/new", NewPage, { title: m.new_heading });
	ui.route("/poll", PollPage, { title: m.heading_one });
	// What a personal link and the shared link open, without signing in.
	ui.route("/answer", AnswerPage, { title: m.heading_one, public: true });
	ui.navItem({
		label: m.heading,
		href: LIST_PAGE,
		order: 46,
		when: availability("used"),
	});
});
