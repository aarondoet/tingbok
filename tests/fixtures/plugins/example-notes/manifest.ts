import { definePlugin } from "@tingbok/plugin-sdk";
import { messageReference } from "../../../helpers/plugin-samples.ts";

/** The dataset fixture: notes on protocols, written by persons (`ctx.datasets`). */
export default definePlugin({
	id: "example:notes",
	version: "1.0.0",
	apiVersion: "^1.0.0",
	title: messageReference("plugin_example_notes_title"),
	description: messageReference("plugin_example_notes_description"),
});
