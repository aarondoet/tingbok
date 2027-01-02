import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";

const ImportPage = lazy(() => import("./ImportPage.svelte"));

export default defineClient(({ ui, availability }) => {
	ui.route("/", ImportPage, { title: m.heading });
	ui.navItem({
		label: m.heading,
		href: "/x/tingbok/import",
		order: 70,
		when: availability("use"),
	});
});
