import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";
import { LIST_PAGE } from "./paths.ts";

const DetailsPage = lazy(() => import("./DetailsPage.svelte"));
const Downloads = lazy(() => import("./Downloads.svelte"));
const ListPage = lazy(() => import("./ListPage.svelte"));
const Panel = lazy(() => import("./Panel.svelte"));
const TypeSettings = lazy(() => import("./TypeSettings.svelte"));

export default defineClient(({ ui, availability }) => {
	ui.route("/", ListPage, { title: m.heading });
	ui.route("/protocol", DetailsPage, {
		title: m.heading_signatures,
		public: true,
	});
	ui.navItem({
		label: m.heading,
		href: LIST_PAGE,
		order: 46,
		when: availability("signer"),
	});
	// Below the approval of the minutes, which usually comes first.
	ui.slot("protocol.view.footer", Panel, { order: 20 });
	ui.slot("protocol.downloads", Downloads, { order: 20 });
	ui.slot("type.form.section", TypeSettings, { order: 70 });
});
