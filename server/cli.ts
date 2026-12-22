import {
	type Config,
	ConfigError,
	reportConfigError,
	resolveConfig,
	validateEnv,
} from "#lib/server/config.ts";
import { logger } from "#lib/server/log.ts";
import { pluginEnvSchemas } from "#lib/plugin-runtime/env-schemas.ts";

/** Validates the configuration for a command-line entry; exits with code 1 when it is invalid. */
export function cliConfig(): Config {
	try {
		const config = resolveConfig(validateEnv(), {
			pluginSchemas: pluginEnvSchemas(),
		});
		logger.level = config.logLevel;
		return config;
	} catch (error) {
		if (!(error instanceof ConfigError)) throw error;
		reportConfigError(error);
		process.exit(1);
	}
}
