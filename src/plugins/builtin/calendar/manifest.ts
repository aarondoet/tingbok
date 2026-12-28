import { definePlugin, outboundAllowList } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { BLOCK_LANG, blockData } from "./block.ts";

/**
 * What happens to an event of a removed source: its calendar object is deleted, or it is kept and marked
 * cancelled (`STATUS:CANCELLED`), per the instance setting.
 */
export const REMOVE_MODES = ["delete", "cancel"] as const;

/** The instance settings: how removals are written. */
export const globalSettings = v.object({
	removeMode: v.optional(v.picklist(REMOVE_MODES), "delete"),
});

/** The settings of one meeting type: the shared calendar that receives its `sharedCalendar` events. */
export const typeSettings = v.object({
	sharedCalendarId: v.pipe(
		v.optional(v.string()),
		v.metadata({ widget: "calendar-shared" }),
		v.title("plugin_builtin_calendar_setting_shared_calendar"),
	),
});

export default definePlugin({
	id: "builtin:calendar",
	version: "0.10.0",
	apiVersion: "^0.0.0",
	// A capture at the compile or the publish writes the events into the block.
	protocolAccess: ["edit"],
	hookPoints: [{ name: "event.before-write", modes: ["before"] }],
	// The people directory names the attendees of an event. Mail writes to them; it reaches this plugin through the
	// meetings, so it is no dependency here and only asked for when there is something to send.
	dependencies: { optional: { "builtin:people": "^0.7.0" } },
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
			// The random token of the link in the mail says who answers.
			id: "builtin:calendar.reply",
			scope: "global",
			rule: { anyone: true },
			label: m.permission_reply,
		},
		{
			// The names of the shared calendars for a meeting type's receiver list: anyone who manages a meeting
			// type may see them, so a type's editor can choose a receiver. Only names; no account data.
			id: "builtin:calendar.shared-names",
			scope: "global",
			rule: { anyType: "manage" },
			label: m.permission_shared_names,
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
		meetingType: typeSettings,
	},
	// The "Upcoming" block: the events of shared calendars in a range, live while the protocol is a draft and
	// captured as a list when it is saved or published. No nesting; the block's body is Markdown.
	syntax: {
		lang: BLOCK_LANG,
		aliases: ["upcoming"],
		bare: "yaml",
		body: "markdown",
		schema: blockData,
		docs: {
			description: m.docs_calendar,
			example: ["```calendar", "range: P30D", "max: 5", "```"].join("\n"),
		},
	},
	docs: { dir: "docs" },
	// The CalDAV servers' outgoing allow-list (ADR 0067): a calendar server on a private address is refused until named.
	env: { CALDAV_ALLOW_PRIVATE: outboundAllowList },
});
