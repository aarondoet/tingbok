import { definePlugin } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import { recordBlock } from "./record.ts";
import { BLOCK_LANG } from "./types.ts";

export default definePlugin({
	id: "tingbok:circulation",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	// The record of a resolution is written into the next protocol of its meeting type.
	protocolAccess: ["edit"],
	dependencies: {
		required: {
			"builtin:people": ">=0.6.0",
			// Keeps motions that were decided without a meeting, and judges votes, since 0.11.0.
			"builtin:motions": ">=0.11.0",
			// The voting engine.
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
			// The plugin shows each reader only what they take part in or may read.
			id: "tingbok:circulation.read",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_read,
		},
		{
			// The account, or the random token of a personal link, says who votes.
			id: "tingbok:circulation.vote",
			scope: "global",
			rule: { anyone: true },
			label: m.permission_vote,
		},
	],
	syntax: {
		lang: BLOCK_LANG,
		bare: "yaml",
		body: "markdown",
		schema: recordBlock,
		docs: {
			description: m.docs_block,
			example: [
				"```circulation",
				"---",
				"resolution: R-7",
				"title: New laptop for the office",
				"date: 2027-02-01",
				"result: accepted",
				"votes: 6/1/0",
				"motion: M-31",
				"---",
				"We buy a laptop for at most 900 euros.",
				"```",
			].join("\n"),
		},
	},
	docs: { dir: "docs" },
});
