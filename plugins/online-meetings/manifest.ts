import { definePlugin, outboundAllowList } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import { URL_MAX } from "./servers.ts";

/** The longest key of a service of another plugin. */
export const PROVIDER_MAX = 200;

/** The room of a meeting opens at most a day before it. */
export const OPEN_MINUTES_MAX = 1440;

/** The longest app ID and shared secret a server may have. */
export const CREDENTIAL_MAX = 500;

const credential = v.pipe(v.string(), v.trim(), v.maxLength(CREDENTIAL_MAX));

/** The settings of one meeting type. The addresses are checked and cleaned when they are saved (`servers.ts`). */
export const typeSettings = v.object({
	// `none` is a type without online meetings of this plugin. Apart from the two servers it knows itself, the value
	// is the key of a service another plugin registered: `<plugin id>/<service id>`.
	provider: v.optional(
		v.pipe(
			v.string(),
			v.maxLength(PROVIDER_MAX),
			v.regex(/^(?:none|jitsi|bigbluebutton|[^\s/]+\/[a-z][a-z0-9_-]*)$/),
			v.title("plugin_tingbok_online_meetings_provider"),
		),
		"none",
	),
	openMinutes: v.optional(
		v.pipe(
			v.number(),
			v.integer(),
			v.minValue(0),
			v.maxValue(OPEN_MINUTES_MAX),
			v.title("plugin_tingbok_online_meetings_open_minutes"),
		),
		15,
	),
	jitsiUrl: v.optional(
		v.pipe(
			v.string(),
			v.maxLength(URL_MAX),
			v.regex(/^(?:https:\/\/[^\s@/?#]+)?$/),
			v.title("plugin_tingbok_online_meetings_jitsi_url"),
		),
		"",
	),
	jitsiAppId: v.optional(
		v.pipe(credential, v.title("plugin_tingbok_online_meetings_jitsi_app_id")),
		"",
	),
	jitsiSecret: v.optional(
		v.pipe(
			credential,
			v.title("plugin_tingbok_online_meetings_jitsi_secret"),
			v.metadata({ secret: true }),
		),
	),
	bbbUrl: v.optional(
		v.pipe(
			v.string(),
			v.maxLength(URL_MAX),
			v.regex(/^(?:https?:\/\/[^\s@?#]+)?$/),
			v.title("plugin_tingbok_online_meetings_bbb_url"),
		),
		"",
	),
	bbbSecret: v.optional(
		v.pipe(
			credential,
			v.title("plugin_tingbok_online_meetings_bbb_secret"),
			v.metadata({ secret: true }),
		),
	),
});

export type TypeSettings = v.InferOutput<typeof typeSettings>;

export default definePlugin({
	id: "tingbok:online-meetings",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	// The meetings plugin shows and sends the URL of a meeting; this one supplies it (`meeting.url`, since 0.9.0).
	dependencies: { required: { "builtin:meetings": ">=0.9.0" } },
	settings: { meetingType: typeSettings },
	// The BigBlueButton servers on private addresses that may be called (Jitsi servers are never called).
	env: { ONLINE_MEETINGS_ALLOW_PRIVATE: outboundAllowList },
	docs: { dir: "docs" },
});
