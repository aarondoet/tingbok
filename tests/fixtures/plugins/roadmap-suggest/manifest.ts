import { definePlugin, outboundAllowList } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";

/** The service that writes the suggestions; without an address there are none. */
export const service = v.object({
	url: v.optional(
		v.pipe(v.string(), v.title("plugin_roadmap_suggest_url")),
		"",
	),
});

/**
 * Stands for the planned writing assistant: a service summarises a transcript that is attached to the protocol, and the
 * editor shows the summary at the cursor until the user takes it.
 */
export default definePlugin({
	id: "roadmap:suggest",
	version: "0.1.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
	settings: { global: service },
	env: { ROADMAP_SUGGEST_ALLOW_PRIVATE: outboundAllowList },
});
