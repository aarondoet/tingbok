import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";

/** The languages a feed can be written in: those this plugin has messages for. */
export const LANGUAGES = ["en", "de"] as const;

export const globalSettings = v.object({
	language: v.optional(
		v.pipe(
			v.picklist(LANGUAGES),
			v.title("plugin_tingbok_feeds_setting_language"),
		),
		"en",
	),
	entries: v.optional(
		v.pipe(
			v.number(),
			v.integer(),
			v.minValue(1),
			v.maxValue(200),
			v.title("plugin_tingbok_feeds_setting_entries"),
		),
		50,
	),
});

export default definePlugin({
	id: "tingbok:feeds",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	settings: { global: globalSettings },
	hookPoints: [{ name: "entry", modes: ["wrap"] }],
	docs: { dir: "docs" },
});
