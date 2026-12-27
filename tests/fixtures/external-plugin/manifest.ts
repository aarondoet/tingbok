import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "external:sample",
	version: "1.0.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		{ id: "external:sample.greet", scope: "global", label: m.permission_greet },
	],
	slots: [{ name: "sample.end" }],
});
