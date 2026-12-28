import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

/**
 * Stands for the planned poll plugin: people choose among dates, and the date with the most votes gets a protocol. The
 * votes are ballots of an official plugin that is installed separately.
 */
export default definePlugin({
	id: "roadmap:poll",
	version: "0.1.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		required: { "builtin:people": "^0.7.0", "tingbok:ballots": "*" },
	},
	permissions: [
		{ id: "roadmap:poll.use", scope: "global", label: m.permission_use },
	],
});
