import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { attendeeEntry } from "./schema.ts";

export default definePlugin({
	id: "builtin:attendance",
	version: "0.1.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	dependencies: { required: { "builtin:people": "^0.2.0" } },
	frontmatter: { attendees: v.array(attendeeEntry) },
	// The ID pass hands the `P` identities of the `attendees` entries to this plugin's server handler
	// (`ctx.identity.assign`); the manifest's assign is the fallback and owns nothing.
	syntax: {
		identity: {
			namespace: "P",
			attach: { namespace: "P", at: { frontmatter: "attendees[*]" } },
			assign: async () => undefined,
		},
	},
});
