import { defineServer } from "@tingbok/plugin-sdk";
import manifest from "./manifest.js";

/** Version 2 keeps `greet` and adds `farewell` (cast like version 1, see its server entry). */
export default defineServer({
	manifest,
	actions: {},
	setup: () =>
		({
			greet: (name: string): string => `Hi, ${name}`,
			farewell: (name: string): string => `Bye, ${name}`,
		}) as never,
});
