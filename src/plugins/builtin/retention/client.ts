import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";

const RetentionPage = lazy(() => import("./RetentionPage.svelte"));

// The page is served under /x/builtin/retention; its link shows only to those who may use it.
export default defineClient(({ ui, availability }) => {
	ui.route("/", RetentionPage, { title: m.page_title });
	ui.navItem({
		label: m.nav_retention,
		href: "/x/builtin/retention",
		order: 60,
		when: availability("manage"),
	});
});
