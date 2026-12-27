import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { DEFAULT_GRACE_DAYS, MAX_DAYS } from "./types.ts";

/** The global settings: how long a marked record waits before it is purged. */
export const globalSettings = v.object({
	graceDays: v.pipe(
		v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_DAYS)),
			DEFAULT_GRACE_DAYS,
		),
		v.title("plugin_builtin_retention_setting_grace_days"),
	),
});

export default definePlugin({
	id: "builtin:retention",
	version: "0.4.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		// Whom a merged person stands for now; without the registry there are no people to forget.
		optional: { "builtin:people": "*" },
	},
	datasetAccess: "purge",
	permissions: [
		{
			id: "builtin:retention.manage",
			scope: "global",
			rule: { admin: true },
			label: m.permission_manage,
		},
	],
	settings: { global: globalSettings },
	hookPoints: [{ name: "record.before-purge", modes: ["before"] }],
	docs: { dir: "docs" },
});
