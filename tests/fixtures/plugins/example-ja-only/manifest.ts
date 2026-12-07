import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "example:ja-only",
	version: "1.0.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
});
