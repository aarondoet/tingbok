import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";
import { LIST_PAGE } from "./paths.ts";

const AnswerPage = lazy(() => import("./AnswerPage.svelte"));
const ListPage = lazy(() => import("./ListPage.svelte"));
const NewPage = lazy(() => import("./NewPage.svelte"));
const PollPage = lazy(() => import("./PollPage.svelte"));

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
