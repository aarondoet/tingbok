import { dbConnectionOptions, isProductionEnv } from "#lib/server/config.ts";
import { connect } from "#lib/server/db/client.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { seeds } from "#lib/server/db/seed/index.ts";
import { parseSeedArgs, runSeeds } from "#lib/server/db/seed/seed.ts";
import { logger } from "#lib/server/log.ts";
import { cliConfig } from "./cli.ts";

/**
 * `npm run seed [-- --seed <n>]`: migrates the database and fills it with demo data. Development
 * only: built by vite.seed.config.ts into .dev/, never into build/ or the image.
 */
const config = cliConfig();
if (isProductionEnv()) {
	logger.fatal(
		"npm run seed creates demo data; it refuses to run with NODE_ENV=production",
	);
	process.exit(1);
}
try {
	const seed = parseSeedArgs(process.argv.slice(2));
	await migrateDatabase(config.db);
	const { db, close } = connect(dbConnectionOptions(config.db), 1);
	try {
		const names = await runSeeds(db, seeds, { seed });
		logger.info(
			{ seed, seeds: names },
			names.length === 0
				? "No seeds to run yet"
				: `Ran ${names.length} seed(s)`,
		);
	} finally {
		await close();
	}
} catch (error) {
	logger.fatal({ err: error }, "Seeding failed; nothing was changed");
	process.exitCode = 1;
}
