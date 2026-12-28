import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import ImportPage from "./ImportPage.svelte";

export default defineClient(({ ui, availability }) => {
	ui.route("/", ImportPage, { title: m.heading });
	ui.navItem({
		label: m.heading,
		href: "/x/tingbok/import",
		order: 70,
		when: availability("use"),
	});
});
