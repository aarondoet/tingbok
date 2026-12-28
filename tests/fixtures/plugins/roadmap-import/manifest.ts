import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

/** Stands for the planned import plugin: a Markdown file and its attachments become a protocol. */
export default definePlugin({
	id: "roadmap:import",
	version: "0.1.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		{ id: "roadmap:import.use", scope: "global", label: m.permission_use },
	],
});
