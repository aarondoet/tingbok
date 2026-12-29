import { definePlugin, outboundAllowList } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { aiTextBlock, uncheckedRule } from "./block.ts";
import { m } from "./i18n.gen.js";
import {
	BLOCK_LANG,
	INSTRUCTIONS_MAX,
	NOTICE_MAX,
	NOTICE_WIDGET,
} from "./types.ts";

/** Without a notice nobody can use anything. */
export const globalSettings = v.object({
	notice: v.optional(
		v.pipe(
			v.string(),
			v.maxLength(NOTICE_MAX),
			v.title("plugin_tingbok_ai_assist_setting_notice"),
			v.description("plugin_tingbok_ai_assist_setting_notice_hint"),
			v.metadata({ widget: NOTICE_WIDGET }),
		),
		"",
	),
});

/** What a meeting type allows. Everything is off until somebody chooses a service. */
export const typeSettings = v.object({
	/** The service that writes texts, by its ID; empty for none. It gets the public parts. */
	textService: v.optional(
		v.pipe(v.string(), v.title("plugin_tingbok_ai_assist_type_text")),
		"",
	),
	/** Whether it also gets internal parts and transcripts. */
	textInternal: v.optional(
		v.pipe(v.boolean(), v.title("plugin_tingbok_ai_assist_type_internal")),
		false,
	),
	/** The service that hears recordings; empty for none. */
	speechService: v.optional(
		v.pipe(v.string(), v.title("plugin_tingbok_ai_assist_type_speech")),
		"",
	),
	instructions: v.optional(
		v.pipe(
			v.string(),
			v.maxLength(INSTRUCTIONS_MAX),
			v.title("plugin_tingbok_ai_assist_type_instructions"),
		),
		"",
	),
});

export default definePlugin({
	id: "tingbok:ai-assist",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		// Without a rule of its own a global permission is for administrators.
		{
			id: "tingbok:ai-assist.manage",
			scope: "global",
			label: m.permission_manage,
		},
	],
	settings: { global: globalSettings, meetingType: typeSettings },
	// The services on private addresses that may be called, such as an Ollama beside the app.
	env: { AI_ASSIST_ALLOW_PRIVATE: outboundAllowList },
	syntax: {
		lang: BLOCK_LANG,
		bare: "markdown",
		body: "markdown",
		// A text for an internal agenda item stands inside its internal part.
		nesting: { inside: { allow: ["core/internal"] } },
		schema: aiTextBlock,
		lintRules: [uncheckedRule],
		docs: {
			description: m.docs_block,
			example: [
				"```ai-text",
				"---",
				"from: transcript",
				"---",
				"The group compared three offers and chose the second one.",
				"```",
			].join("\n"),
		},
	},
	docs: { dir: "docs" },
});
