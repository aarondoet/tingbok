import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { BLOCK_LANG, MEETING_URL_MAX, meetingBlock } from "./block.ts";

/** The instance settings: how far ahead the recurrences create planned protocols (days). */
export const globalSettings = v.object({
	recurrenceDaysAhead: v.optional(
		v.pipe(
			v.number(),
			v.integer(),
			v.minValue(1),
			v.maxValue(366),
			v.title("plugin_builtin_meetings_setting_days_ahead"),
		),
		14,
	),
});

/**
 * The settings of one meeting type. `calendarAudience` is `readers` (everyone who may read the type) or `groups`
 * (the SSO groups in `calendarGroups`); `inviteExpected` invites the expected members to
 * the planned meetings; `defaultUrl` is the online meeting URL of meetings without their own;
 * `createAtCompile` plans the next meeting at each compile of a draft.
 */
export const typeSettings = v.object({
	pushToCalendars: v.optional(
		v.pipe(
			v.boolean(),
			v.title("plugin_builtin_meetings_setting_push_to_calendars"),
		),
		true,
	),
	calendarAudience: v.optional(
		v.pipe(
			v.picklist(["readers", "groups"]),
			v.title("plugin_builtin_meetings_setting_calendar_audience"),
		),
		"readers",
	),
	calendarGroups: v.optional(
		v.pipe(
			v.array(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(200))),
			v.title("plugin_builtin_meetings_setting_calendar_groups"),
		),
		[],
	),
	inviteExpected: v.optional(
		v.pipe(
			v.boolean(),
			v.title("plugin_builtin_meetings_setting_invite_expected"),
		),
		true,
	),
	defaultUrl: v.optional(
		v.pipe(
			v.string(),
			v.trim(),
			v.maxLength(MEETING_URL_MAX),
			// A settings schema allows no custom check: empty, or `https://` and a host without credentials.
			v.regex(/^(?:https:\/\/[^\s@/?#]+(?:[/?#]\S*)?)?$/),
			v.title("plugin_builtin_meetings_setting_default_url"),
		),
		"",
	),
	createAtCompile: v.optional(
		v.pipe(
			v.boolean(),
			v.title("plugin_builtin_meetings_setting_create_at_compile"),
		),
		false,
	),
});

export default definePlugin({
	id: "builtin:meetings",
	version: "0.12.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	// Calendar events are written through the calendar plugin only; without it meetings work as before. Without
	// motions an approval is set by hand only (no approval motion).
	// A compile creates and moves the planned protocol of the next meeting, and recurrence creates more.
	protocolAccess: ["edit", "create"],
	dependencies: {
		optional: {
			"builtin:attendance": "^0.9.0",
			"builtin:calendar": "^0.11.0",
			"builtin:motions": ">=0.7.0 <0.12.0",
		},
	},
	// Another plugin may supply the online meeting URL of a meeting (one that runs the rooms).
	// Another may object to an approval of minutes.
	hookPoints: [
		{ name: "meeting.url", modes: ["resolve"] },
		{ name: "protocol.before-approve", modes: ["collect"] },
	],
	slots: [{ name: "meeting.card" }, { name: "approval.panel" }],
	permissions: [
		{
			id: "builtin:meetings.read",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_read,
		},
	],
	settings: {
		global: globalSettings,
		meetingType: typeSettings,
	},
	// The planned protocol of a meeting carries its location as this front-matter key.
	frontmatter: {
		location: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(200))),
	},
	// The `meeting` fence. It declares no nesting, so it cannot sit inside an internal part (core diagnostic).
	// Its identity `N` is assigned at the compile, not when the block is typed.
	syntax: {
		lang: BLOCK_LANG,
		bare: "yaml",
		body: "markdown",
		schema: meetingBlock,
		docs: {
			description: m.docs_meeting,
			example: [
				"```meeting",
				"date: 2027-02-01 19:00",
				"title: Board meeting",
				"location: Room 2",
				"url: https://meet.example.org/board",
				"agenda:",
				"  - Opening",
				"  - Budget",
				"```",
			].join("\n"),
		},
		identity: {
			namespace: "N",
			activation: "compile",
			assign: async () => undefined,
		},
	},
	docs: { dir: "docs" },
});
