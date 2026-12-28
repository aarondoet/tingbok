import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { DEFAULT_LANGUAGE, languageSchema } from "./language.ts";
import { m } from "./i18n.gen.js";

/** The instance settings. */
export const globalSettings = v.object({
	defaultLanguage: v.pipe(
		v.optional(languageSchema, DEFAULT_LANGUAGE),
		v.title("plugin_builtin_search_setting_default_language"),
	),
	anonymousSearch: v.pipe(
		v.optional(v.boolean(), true),
		v.title("plugin_builtin_search_setting_anonymous_search"),
	),
	userRateLimitPerMinute: v.pipe(
		v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10000)),
			120,
		),
		v.title("plugin_builtin_search_setting_user_rate_limit"),
	),
	anonymousRateLimitPerMinute: v.pipe(
		v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(10000)),
			20,
		),
		v.title("plugin_builtin_search_setting_anonymous_rate_limit"),
	),
	extractMaxMegabytes: v.pipe(
		v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(1000)),
			25,
		),
		v.title("plugin_builtin_search_setting_extract_max_megabytes"),
		v.description("plugin_builtin_search_setting_extract_hint"),
	),
	extractTimeoutSeconds: v.pipe(
		v.optional(
			v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(600)),
			60,
		),
		v.title("plugin_builtin_search_setting_extract_timeout_seconds"),
	),
});

/** What one meeting type says about its text-search language (absent: the instance default). */
export const typeSettings = v.object({
	language: v.optional(
		v.pipe(languageSchema, v.title("plugin_builtin_search_setting_language")),
	),
});

export default definePlugin({
	id: "builtin:search",
	version: "0.4.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		{
			id: "builtin:search.use",
			scope: "global",
			// Anonymous visitors reach the query too; the query refuses them while anonymous search is off.
			rule: { anyone: true },
			label: m.permission_use,
		},
		{
			id: "builtin:search.manage",
			scope: "global",
			rule: { admin: true },
			label: m.permission_manage,
		},
	],
	settings: { global: globalSettings, meetingType: typeSettings },
	// Providers answer this point with a full sync of their entries: the index is rebuilt from scratch.
	hookPoints: [{ name: "rebuild", modes: ["after"] }],
	components: [{ name: "ResultRow" }, { name: "HandleField" }],
	docs: { dir: "docs" },
});
