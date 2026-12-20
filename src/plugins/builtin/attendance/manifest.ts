import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import {
	ARCHIVED_PERSON_RULE,
	archivedPerson,
	sameNameGuest,
	SAME_NAME_GUEST_RULE,
} from "./lint.ts";
import { attendeeEntry } from "./schema.ts";

export default definePlugin({
	id: "builtin:attendance",
	version: "0.5.1",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	dependencies: { required: { "builtin:people": "^0.3.0" } },
	// Opens the statistics page, which lists the meeting types the caller may read internally. Each
	// type's figures still need `core:protocol.read-internal` on that type.
	permissions: [
		{
			id: "builtin:attendance.statistics",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_statistics,
		},
	],
	// Optional: a protocol without attendance has no such key, and an absent key must not block publishing.
	frontmatter: { attendees: v.optional(v.array(attendeeEntry)) },
	// The expected members of a meeting type: a people group whose active members form the checklist.
	settings: {
		meetingType: v.object({
			expectedGroup: v.pipe(
				v.optional(v.string()),
				v.metadata({ widget: "people-group" }),
				v.title("plugin_builtin_attendance_setting_expected_group"),
			),
		}),
	},
	// The ID pass hands the `P` identities of the `attendees` entries to this plugin's server handler
	// (`ctx.identity.assign`); the manifest's assign is the fallback and owns nothing.
	syntax: {
		identity: {
			namespace: "P",
			attach: { namespace: "P", at: { frontmatter: "attendees[*]" } },
			assign: async () => undefined,
		},
		// A guest entry named like a person of the directory is hinted, never merged. An entry for an
		// archived person is hinted too: it still counts in the history.
		lintRules: [
			{
				id: SAME_NAME_GUEST_RULE,
				level: "info",
				check: sameNameGuest,
			},
			{
				id: ARCHIVED_PERSON_RULE,
				level: "info",
				check: archivedPerson,
			},
		],
	},
	docs: { dir: "docs" },
});
