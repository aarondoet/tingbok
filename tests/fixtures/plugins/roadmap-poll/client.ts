import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import Polls from "./Polls.svelte";
import type {} from "./types.ts";

export default defineClient(({ ui }) => {
	ui.navItem({ label: m.title, href: "/x/roadmap/poll", icon: "square-check" });
	ui.route("/", Polls, { title: m.title });
});
