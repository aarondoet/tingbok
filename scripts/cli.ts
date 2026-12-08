/*
 * `npm run cli -- lint <file>`: the command line of the document format. The command itself is in
 * `src/lib/syntax/cli.ts`; this script only connects it to the process.
 *
 * The module runs through Vite's module runner, as the other build scripts do: the message runtime
 * it imports uses TypeScript constructs that Node's type stripping does not accept.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const { module } = await runnerImport<
	typeof import("../src/lib/syntax/cli.ts")
>(fileURLToPath(new URL("../src/lib/syntax/cli.ts", import.meta.url)), {
	root,
	configFile: false,
	logLevel: "silent",
});
process.exitCode = await module.runCli(process.argv.slice(2), {
	readFile: (path) => readFileSync(path, "utf8"),
	out: (line) => console.log(line),
	err: (line) => console.error(line),
});
