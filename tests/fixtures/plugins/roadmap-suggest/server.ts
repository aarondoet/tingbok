import { defineServer } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { declared } from "./actions.js";
import manifest from "./manifest.js";

const reply = v.object({ summary: v.string() });

export default defineServer({
	manifest,
	actions: declared,
	setup: ({ actions, attachments, http, settings }) => {
		// Runs for the editor's user, who gets the text only of attachments they may read.
		actions.define("summary", {
			...declared.summary,
			permission: "core:protocol.edit",
			protocol: "protocolId",
			handler: async ({ protocolId }) => {
				const { url } = await settings.global.get();
				const transcript = (await attachments.list(protocolId)).find(
					({ mime }) => mime === "text/plain",
				);
				if (url === "" || transcript === undefined) return {};
				const file = await attachments.read(protocolId, transcript.id);
				const response = await http.fetch(url, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						transcript: await new Response(file?.body).text(),
					}),
				});
				if (!response.ok) return {};
				return { text: v.parse(reply, await response.json()).summary };
			},
		});
	},
});
