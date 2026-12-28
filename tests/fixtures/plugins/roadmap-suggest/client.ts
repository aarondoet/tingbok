import { defineClient } from "@tingbok/plugin-sdk";
import Ask from "./Ask.svelte";
import type {} from "./types.ts";

export default defineClient(({ ui }) => {
	ui.slot("editor.toolbar.extra", Ask);
	ui.editor.extension({ visual: () => import("./visual.js") });
});
