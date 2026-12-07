import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "example:consumer",
	version: "1.0.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		optional: { "example:lib": "^1.0.0" },
	},
});
