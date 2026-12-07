import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "example:hello",
	version: "1.0.0",
	apiVersion: "^1.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		{ id: "example:hello.greet", scope: "global", label: m.permission_greet },
	],
	settings: {
		global: v.object({
			greeting: v.pipe(
				v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(40))),
				v.title("plugin_example_hello_setting_greeting"),
			),
		}),
	},
});
