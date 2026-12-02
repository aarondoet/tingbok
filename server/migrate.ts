import { log } from "#lib/server/log.ts";
import { cliConfig } from "./cli.ts";

/**
 * `node build/migrate.js`: applies database migrations, one instance at a time.
 * The database layer does not exist yet, so this only validates the configuration.
 */
cliConfig();
log("info", "No migrations to apply yet.");
