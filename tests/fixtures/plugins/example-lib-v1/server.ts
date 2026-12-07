import { defineServer } from "@tingbok/plugin-sdk";

/**
 * Version 1 exports `greet`. The exports are cast to `never`: augmenting `PluginExports` for a sample
 * would change the union every plugin's exports are checked against, so samples do not do that.
 */
export default defineServer(
	() => ({ greet: (name: string): string => `Hi, ${name}` }) as never,
);
