import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { logger } from "#lib/server/log.ts";
import { cliConfig } from "./cli.ts";

/**
 * `node build/migrate.js`: applies pending database migrations, one instance at a time. Every
 * instance also does this at startup; the command is for migrating before a rollout.
 */
const config = cliConfig();
try {
	const { applied, version } = await migrateDatabase(config.db);
	logger.info(
		{ applied, schemaVersion: version },
		`Applied ${applied} migration(s); database schema version ${version}`,
	);
} catch (error) {
	logger.fatal({ err: error }, "Could not migrate the database");
	process.exitCode = 1;
}
