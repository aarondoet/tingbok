import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "tingbok:import",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		required: {
			// Says who the people in the attendance lists are.
			"builtin:people": ">=0.6.0",
		},
	},
	permissions: [
		// Without a rule of its own a global permission is for administrators.
		{ id: "tingbok:import.use", scope: "global", label: m.permission_use },
	],
	docs: { dir: "docs" },
});
