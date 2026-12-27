import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "tingbok:ballots",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		required: {
			"builtin:people": ">=0.6.0",
			// Tells who may vote on each motion since 0.8.0.
			"builtin:attendance": ">=0.8.0",
			// Lists the motions of a protocol and records a vote in one since 0.8.0.
			"builtin:motions": ">=0.8.0",
		},
	},
	docs: { dir: "docs" },
});
