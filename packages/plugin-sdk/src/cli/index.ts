/*
 * The `tingbok-plugin` command. `tingbok-plugin i18n [dir]` generates `i18n.gen.js` and its types
 * from the plugin's own messages. The other commands (`new`, `check`) come later.
 */
import { resolve } from "node:path";
import { writePluginI18n } from "./tooling/i18n.ts";

const USAGE = "usage: tingbok-plugin i18n [dir]";

/** Runs one command; returns the exit code. Output goes to the given functions. */
export function main(
	argv: readonly string[],
	{
		cwd = process.cwd(),
		out = console.log,
		err = console.error,
	}: {
		cwd?: string;
		out?: (line: string) => void;
		err?: (line: string) => void;
	} = {},
): number {
	const [command, dir = "."] = argv;
	if (command !== "i18n" || argv.length > 2) {
		err(USAGE);
		return 2;
	}
	try {
		const { id, keys } = writePluginI18n(resolve(cwd, dir));
		out(`tingbok-plugin i18n: ${keys.length} messages for ${id}`);
		return 0;
	} catch (error) {
		err(`tingbok-plugin: ${(error as Error).message}`);
		return 1;
	}
}
