/*
 * `tingbok:ballots`, for the tests of plugins that hold votes through it, and the voter's part of a secret vote: a
 * plugin may not import another one.
 */
import type { TestPlugin } from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import manifest from "../../plugins/ballots/manifest.ts";
import server from "../../plugins/ballots/server.ts";

export const ballotsPlugin: TestPlugin = {
	manifest,
	server: server as never,
	migrations: fileURLToPath(
		new URL("../../plugins/ballots/drizzle", import.meta.url),
	),
};
export {
	blankPapers,
	blindedOf,
	type Paper,
	signPapers,
} from "../../plugins/ballots/papers.ts";
