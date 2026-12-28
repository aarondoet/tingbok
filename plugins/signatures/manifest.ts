import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "tingbok:signatures",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		required: { "builtin:people": ">=0.6.0" },
		optional: {
			"builtin:mail": ">=0.6.0",
			// Knows whether the minutes are approved.
			"builtin:meetings": ">=0.9.0",
		},
	},
	permissions: [
		{
			// Everybody who may read a published protocol sees who signed it.
			id: "tingbok:signatures.read",
			scope: "global",
			rule: { anyone: true },
			label: m.permission_read,
		},
		{
			// The people group of a role says who may sign for it.
			id: "tingbok:signatures.sign",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_sign,
		},
	],
	docs: { dir: "docs" },
});
