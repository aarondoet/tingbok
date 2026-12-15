import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";

/**
 * What happens to an event of a removed source: its calendar object is deleted, or it is kept and marked
 * cancelled (`STATUS:CANCELLED`), per the instance setting.
 */
export const REMOVE_MODES = ["delete", "cancel"] as const;

/** The instance settings: how removals are written, and the shared calendar events go to. */
export const globalSettings = v.object({
	removeMode: v.optional(v.picklist(REMOVE_MODES), "delete"),
	sharedCalendarId: v.optional(v.string()),
});

export default definePlugin({
	id: "builtin:calendar",
	version: "0.1.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		{
			id: "builtin:calendar.read",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_read,
		},
		{
			id: "builtin:calendar.create-event",
			scope: "global",
			rule: { anyType: "editorial" },
			label: m.permission_create_event,
		},
		{
			id: "builtin:calendar.manage",
			scope: "global",
			rule: { admin: true },
			label: m.permission_manage,
		},
	],
	settings: {
		global: globalSettings,
	},
});
