import { defineServer } from "@tingbok/plugin-sdk";
import manifest from "./manifest.ts";

type Library = { greet(name: string): string };

/**
 * Greets through example:lib when it runs in the declared range, else says so. The export is cast
 * like the libraries' (see example-lib-v1/server.ts).
 */
export default defineServer({
	manifest,
	actions: {},
	setup: ({ plugins }) =>
		({
			greet: (name: string): string => {
				const library = plugins.get("example:lib") as Library | undefined;
				return library ? library.greet(name) : "no library";
			},
		}) as never,
});
