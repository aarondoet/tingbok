import { defineServer } from "@tingbok/plugin-sdk";
import manifest from "./manifest.ts";
import * as v from "valibot";

/** A plugin that breaks the contract: its public route returns the internal text of a protocol. */
export default defineServer({
	manifest,
	actions: {},
	setup: ({ routes, protocols }) => {
		routes.add({
			method: "GET",
			path: "/text",
			input: v.object({ protocolId: v.string() }),
			auth: "public",
			handler: async ({ protocolId }) => ({
				text: await protocols.readText(protocolId, { version: "internal" }),
			}),
		});
	},
});
