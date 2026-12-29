import { definePlugin, outboundAllowList } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";

/** Whether a text looks like a private key with its certificates. The server reads what they hold. */
const isPem = (text: string): boolean =>
	["PRIVATE KEY", "CERTIFICATE"].every((label) =>
		text.includes(`${label}-----`),
	);

export default definePlugin({
	id: "tingbok:signatures",
	version: "0.0.0",
	apiVersion: ">=0.0.0",
	title: m.title,
	description: m.description,
	dependencies: {
		required: { "builtin:people": ">=0.6.0" },
		optional: {
			"builtin:mail": ">=0.6.0",
			// Knows whether the minutes are approved.
			"builtin:meetings": ">=0.9.0",
		},
	},
	permissions: [
		{
			// Everybody who may read a published protocol sees who signed it.
			id: "tingbok:signatures.read",
			scope: "global",
			rule: { anyone: true },
			label: m.permission_read,
		},
		{
			// The people group of a role says who may sign for it.
			id: "tingbok:signatures.sign",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_sign,
		},
	],
	// Signatures with certificates need the first two. See the guide.
	secrets: {
		SIGNATURES_CA: v.optional(
			v.pipe(
				v.string(),
				v.check(isPem, "must be a private key and its certificates, in PEM"),
			),
		),
		SIGNATURES_TIMESTAMP_AUTHORIZATION: v.optional(v.string()),
	},
	env: {
		SIGNATURES_TIMESTAMP_URL: v.optional(v.pipe(v.string(), v.url())),
		SIGNATURES_ALLOW_PRIVATE: outboundAllowList,
	},
	docs: { dir: "docs" },
});
