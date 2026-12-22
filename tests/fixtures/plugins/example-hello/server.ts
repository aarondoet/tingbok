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
	setup: ({ actions, routes, settings }) => {
		const word = async () => (await settings.global.get()).greeting ?? "Hello";
		actions.define("greet", {
			input: greetInput,
			output: greetOutput,
			permission: "example:hello.greet",
			handler: async ({ name }) => ({ text: `${await word()}, ${name}!` }),
		});
		routes.add({
			method: "GET",
			path: "/greeting",
			input: greetInput,
			output: greetOutput,
			permission: "example:hello.greet",
			handler: async ({ name }) => ({ text: `${await word()}, ${name}!` }),
		});
	},
});
