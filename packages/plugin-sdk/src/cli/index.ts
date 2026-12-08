/*
 * The `tingbok-plugin` command:
 *   tingbok-plugin i18n [dir]                  generates i18n.gen.js and its types from the plugin's messages
 *   tingbok-plugin new <namespace>:<name>      writes the plugin template into the folder <name>
 *   tingbok-plugin check [dir] [--host <path>] checks a plugin folder (and its host, when given)
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writePluginI18n } from "../tooling/i18n.ts";
import { checkPluginFolder, hostSdkVersion, runHostChecks } from "./check.ts";
import { newPlugin } from "./new.ts";

const USAGE = [
	"usage: tingbok-plugin i18n [dir]",
	"       tingbok-plugin new <namespace>:<name>",
	"       tingbok-plugin check [dir] [--host <path>]",
].join("\n");

type Output = (line: string) => void;

/** The folder of the `@tingbok/plugin-sdk` package this command runs from (the workspace or the tarball). */
export function sdkRoot(
	start = dirname(fileURLToPath(import.meta.url)),
): string {
	let current = start;
	for (;;) {
		const file = join(current, "package.json");
		if (existsSync(file)) {
			const name = (JSON.parse(readFileSync(file, "utf8")) as { name?: string })
				.name;
			if (name === "@tingbok/plugin-sdk") return current;
		}
		const parent = dirname(current);
		if (parent === current)
			throw new Error("the plugin SDK package was not found");
		current = parent;
	}
}

/** Runs one command; returns the exit code. Output goes to the given functions. */
export function main(
	argv: readonly string[],
	{
		cwd = process.cwd(),
		out = console.log,
		err = console.error,
		sdk = sdkRoot,
		runHost = runHostChecks,
	}: {
		cwd?: string;
		out?: Output;
		err?: Output;
		sdk?: () => string;
		runHost?: typeof runHostChecks;
	} = {},
): number {
	const [command, ...args] = argv;
	try {
		if (command === "i18n" && args.length <= 1) {
			const { id, keys } = writePluginI18n(resolve(cwd, args[0] ?? "."));
			out(`tingbok-plugin i18n: ${keys.length} messages for ${id}`);
			return 0;
		}
		if (command === "new" && args.length === 1) {
			const root = sdk();
			const version = (
				JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
					version: string;
				}
			).version;
			const folder = newPlugin({
				id: args[0]!,
				cwd,
				templateDir: join(root, "template"),
				version,
			});
			out(`tingbok-plugin new: wrote ${folder}`);
			return 0;
		}
		if (command === "check") {
			const hostAt = args.indexOf("--host");
			const host = hostAt === -1 ? undefined : args[hostAt + 1];
			const positional = args.filter(
				(_, i) => hostAt === -1 || (i !== hostAt && i !== hostAt + 1),
			);
			if (positional.length > 1 || (hostAt !== -1 && host === undefined)) {
				err(USAGE);
				return 2;
			}
			const dir = resolve(cwd, positional[0] ?? ".");
			const problems = checkPluginFolder(dir);
			let hostLines: string[] = [];
			let hostOk = true;
			if (host !== undefined) {
				const hostDir = resolve(cwd, host);
				hostSdkVersion(hostDir);
				({ ok: hostOk, lines: hostLines } = runHost(hostDir, dir));
			}
			if (problems.length > 0 || !hostOk) {
				for (const line of [...problems, ...hostLines]) {
					err(`tingbok-plugin check: ${line}`);
				}
				return 1;
			}
			for (const line of hostLines) out(`tingbok-plugin check: ${line}`);
			out(`tingbok-plugin check: ${dir} passes`);
			return 0;
		}
	} catch (error) {
		err(`tingbok-plugin: ${(error as Error).message}`);
		return 1;
	}
	err(USAGE);
	return 2;
}
