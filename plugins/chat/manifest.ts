import { definePlugin, outboundAllowList } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { CHANNEL_WIDGET, EVENTS, RULE_ACTION, TEXT_MAX } from "./types.ts";

/** What a rule posts and where. */
export const ruleConfig = v.object({
	channel: v.pipe(
		v.string(),
		v.minLength(1),
		v.maxLength(64),
		v.title("plugin_tingbok_chat_rule_channel"),
		v.metadata({ widget: CHANNEL_WIDGET }),
	),
	text: v.optional(
		v.pipe(
			v.string(),
			v.trim(),
			v.maxLength(TEXT_MAX),
			v.title("plugin_tingbok_chat_rule_text"),
			v.description("plugin_tingbok_chat_rule_text_hint"),
			v.metadata({ widget: "textarea" }),
		),
	),
});

/** The settings of one meeting type: what is announced where, one row for each channel and event. */
export const typeSettings = v.object({
	announcements: v.pipe(
		v.optional(
			v.array(
				v.object({
					channel: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
					event: v.picklist(EVENTS),
				}),
			),
			[],
		),
		v.title("plugin_tingbok_chat_title"),
	),
});

export default definePlugin({
	id: "tingbok:chat",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		optional: {
			"builtin:meetings": ">=0.9.0",
			"builtin:motions": ">=0.8.0",
			// Gives the public text of a todo (`publicText`).
			"builtin:todos": ">=0.14.0",
		},
	},
	permissions: [
		// Without a rule of its own a global permission is for administrators.
		{ id: "tingbok:chat.manage", scope: "global", label: m.permission_manage },
		{
			// The control of a rule asks without a meeting type; the names go only to those who manage one.
			id: "tingbok:chat.choose",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_choose,
		},
	],
	hookPoints: [{ name: "message.before-queue", modes: ["before"] }],
	ruleActions: [
		{
			id: RULE_ACTION,
			label: m.rule_action,
			config: ruleConfig,
			preview: "previewRule",
		},
	],
	settings: { meetingType: typeSettings },
	// The services on private addresses that may be called, such as an Apprise API beside the app.
	env: { CHAT_ALLOW_PRIVATE: outboundAllowList },
	docs: { dir: "docs" },
});
