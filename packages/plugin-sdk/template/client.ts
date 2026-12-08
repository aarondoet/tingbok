import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import Hello from "./Hello.svelte";

// The page is served to signed-in users at /x/<namespace>/<name>/hello.
export default defineClient(({ ui }) => {
	ui.route("/hello", Hello, { title: m.title });
});
