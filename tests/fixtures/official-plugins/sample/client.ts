import { defineClient } from "@tingbok/plugin-sdk";
import Hello from "./Hello.svelte";
import { m } from "./i18n.gen.js";

export default defineClient(({ ui }) => {
	ui.route("/hello", Hello, { public: true, title: m.title });
});
