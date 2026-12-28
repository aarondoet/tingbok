import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "tingbok:polls",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		required: {
			"builtin:people": ">=0.6.0",
			// The voting engine: the votes of anonymous polls.
			"tingbok:ballots": ">=0.0.0",
		},
		optional: {
			"builtin:calendar": ">=0.9.0",
			"builtin:mail": ">=0.6.0",
			"builtin:meetings": ">=0.9.0",
		},
	},
	permissions: [
		{
			// The plugin shows each reader only the polls they started or are asked in.
			id: "tingbok:polls.read",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_read,
		},
		{
			// The same people as for calendar events with invitations.
			id: "tingbok:polls.create",
			scope: "global",
			rule: { anyType: "editorial" },
			label: m.permission_create,
		},
		{
			// The account, or the random token of a link, says who answers.
			id: "tingbok:polls.answer",
			scope: "global",
			rule: { anyone: true },
			label: m.permission_answer,
		},
	],
	docs: { dir: "docs" },
});
