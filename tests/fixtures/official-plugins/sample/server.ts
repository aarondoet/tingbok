import { defineServer } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import manifest from "./manifest.ts";
import { namesOf } from "./names.ts";

const input = v.object({ names: v.string() });
const output = v.object({ names: v.array(v.string()) });

export default defineServer({
	manifest,
	actions: { greet: { input, output } },
	setup: ({ actions }) => {
		actions.define("greet", {
			input,
			output,
			permission: "tingbok:sample.greet",
			handler: async ({ names }) => ({ names: namesOf(names) }),
		});
	},
});
