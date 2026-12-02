import {
	type Config,
	ConfigError,
	reportConfigError,
	resolveConfig,
	validateEnv,
} from "#lib/server/config.ts";

/** Validates the configuration for a command-line entry; exits with code 1 when it is invalid. */
export function cliConfig(): Config {
	try {
		return resolveConfig(validateEnv());
	} catch (error) {
		if (!(error instanceof ConfigError)) throw error;
		reportConfigError(error);
		process.exit(1);
	}
}
