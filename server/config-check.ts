import { describeSources } from "#lib/server/config.ts";
import { cliConfig } from "./cli.ts";

/**
 * `npm run config:check`: validates the configuration exactly as the app does at startup and
 * prints where each value comes from. It never prints a value. Exits with 1 when invalid.
 */
const config = cliConfig();
const rows = describeSources(config);
const width = Math.max(...rows.map((row) => row.name.length));
for (const { name, source } of rows)
	console.log(`${name.padEnd(width)}  ${source}`);
for (const warning of config.warnings) console.log(`warning: ${warning}`);
console.log("Configuration is valid.");
