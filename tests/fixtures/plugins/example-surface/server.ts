import { defineServer } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import manifest from "./manifest.js";

const saveInput = v.object({ note: v.pipe(v.string(), v.minLength(1)) });
const saveOutput = v.object({ note: v.string() });

export default defineServer({
	manifest,
	actions: { save: { input: saveInput, output: saveOutput } },
	setup: ({ actions, db, hooks }) => {
		const saved = hooks.defineHook("saved", saveInput);
		actions.define("save", {
			input: saveInput,
			output: saveOutput,
			permission: "example:surface.use",
			handler: async ({ note }) => {
				await db.transaction((tx) => hooks.run(saved, { note }, { tx }));
				return { note };
			},
		});
	},
});
