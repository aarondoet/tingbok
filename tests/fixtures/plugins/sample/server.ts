import { defineServer } from "@tingbok/plugin-sdk";
import manifest from "./manifest.js";

export default defineServer({
	manifest,
	actions: {},
	setup: ({ actor, routes }) => {
		const form = { method: "POST", body: "form", maxBytes: 1000 } as const;
		const answer = (input: FormData) => ({
			command: input.get("command"),
			actor: actor().kind,
		});
		routes.add({ ...form, path: "/hook", auth: "public", handler: answer });
		routes.add({
			...form,
			path: "/signed-in",
			permission: "core:meeting-type.read",
			resource: () => ({ typeId: "none" }),
			handler: answer,
		});
	},
});
