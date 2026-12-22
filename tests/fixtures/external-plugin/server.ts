import { defineServer } from "@tingbok/plugin-sdk";
import manifest from "./manifest.ts";
import * as v from "valibot";

const greetInput = v.object({ name: v.pipe(v.string(), v.minLength(1)) });
const greetOutput = v.object({ text: v.string() });

export default defineServer({
	manifest,
	actions: {
		greet: { input: greetInput, output: greetOutput },
	},
	setup: ({ actions }) => {
		actions.define("greet", {
			input: greetInput,
			output: greetOutput,
			permission: "external:sample.greet",
			handler: async ({ name }) => ({ text: `Hello, ${name}!` }),
		});
	},
});
