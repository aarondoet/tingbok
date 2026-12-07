import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import Hello from "./Hello.svelte";
import Private from "./Private.svelte";

export default defineClient(({ ui }) => {
	ui.route("/hello", Hello, { public: true, title: m.title });
	ui.route("/private", Private, { title: m.title });
});
