import { definePlugin, outboundAllowList } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";

/** The connection to the chat, and which of its channels belong to which meeting types. */
export const connection = v.object({
	signingSecret: v.optional(
		v.pipe(
			v.string(),
			v.title("plugin_roadmap_chat_signing_secret"),
			v.metadata({ secret: true }),
		),
	),
	webhookUrl: v.optional(
		v.pipe(
			v.string(),
			v.title("plugin_roadmap_chat_webhook_url"),
			v.metadata({ secret: true }),
		),
	),
	/** What the plugin writes in the background has no reader whose language it could use. */
	language: v.pipe(
		v.optional(v.string(), "en"),
		v.title("plugin_roadmap_chat_language"),
	),
	channels: v.pipe(
		v.optional(
			v.array(
				v.object({
					channel: v.pipe(v.string(), v.title("plugin_roadmap_chat_channel")),
					type: v.pipe(v.string(), v.title("plugin_roadmap_chat_type")),
				}),
			),
			[],
		),
		v.title("plugin_roadmap_chat_channels"),
	),
});

/**
 * Stands for the planned chat plugin: `/todo Call Max` in a channel becomes a todo of the next protocol, and published
 * protocols are announced in the chat. The requests have Slack's form, which other chats use as well.
 */
export default definePlugin({
	id: "roadmap:chat",
	version: "0.1.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
	dependencies: { required: { "builtin:todos": "^0.14.0" } },
	// Whoever writes in the chat is not signed in here, so the plugin writes the todo itself.
	protocolAccess: ["edit"],
	settings: { global: connection },
	env: { ROADMAP_CHAT_ALLOW_PRIVATE: outboundAllowList },
});
