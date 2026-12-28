import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import Import from "./Import.svelte";
import type {} from "./types.ts";

export default defineClient(({ ui }) => {
	ui.navItem({ label: m.title, href: "/x/roadmap/import", icon: "file-text" });
	ui.route("/", Import, { title: m.title });
});
