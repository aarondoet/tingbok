import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "example:plugin",
	version: "0.1.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		{ id: "example:plugin.greet", scope: "global", label: m.permission_greet },
	],
});
