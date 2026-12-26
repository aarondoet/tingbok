import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

/** Uses each extension point of the SDK once, in the smallest way that shows it works. */
export default definePlugin({
	id: "example:surface",
	version: "0.1.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		{ id: "example:surface.use", scope: "global", label: m.permission_use },
	],
	hookPoints: [{ name: "saved", modes: ["after"] }],
});
