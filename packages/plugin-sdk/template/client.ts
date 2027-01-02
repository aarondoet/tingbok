import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { m } from "./i18n.gen.js";

// Loaded when the page is opened, not on every page of the app.
const Hello = lazy(() => import("./Hello.svelte"));

// The page is served to signed-in users at /x/<namespace>/<name>/hello.
export default defineClient(({ ui }) => {
	ui.route("/hello", Hello, { title: m.title });
});
