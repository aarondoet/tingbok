import { definePlugin, outboundAllowList } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { MOMENTS } from "./types.ts";

/** The settings of one meeting type: which targets get its protocols, and when. */
export const typeSettings = v.object({
	targets: v.pipe(
		v.optional(
			v.array(
				v.object({
					target: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
					moment: v.picklist(MOMENTS),
				}),
			),
			[],
		),
		v.title("plugin_tingbok_archive_title"),
	),
});

export default definePlugin({
	id: "tingbok:archive",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		optional: {
			"builtin:mail": ">=0.6.0",
			// Knows whether the minutes are approved.
			"builtin:meetings": ">=0.9.0",
			// Gives the signed PDF.
			"tingbok:signatures": ">=0.0.0",
		},
	},
	permissions: [
		// Without a rule of its own a global permission is for administrators.
		{
			id: "tingbok:archive.manage",
			scope: "global",
			label: m.permission_manage,
		},
	],
	settings: { meetingType: typeSettings },
	// The services on private addresses that may be called, such as a Paperless beside the app.
	env: { ARCHIVE_ALLOW_PRIVATE: outboundAllowList },
	docs: { dir: "docs" },
});
