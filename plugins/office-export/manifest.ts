import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "tingbok:office-export",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	docs: { dir: "docs" },
});
