import * as env from "$app/env/private";
import type { EnvValues } from "../../env.ts";
import {
	type Config,
	ConfigError,
	reportConfigError,
	resolveConfig,
} from "./config.ts";
import { logger, setLogInstance } from "./log.ts";
import { pluginEnvSchemas } from "../plugin-runtime/env-schemas.ts";

let current: Config | undefined;

/**
 * Validates the configuration once at startup and logs the instance time zone and any warnings.
 * An invalid configuration ends the process with a readable list of problems (no secret values).
 */
export function startup(
	values: EnvValues = env as unknown as EnvValues,
	exit: (code: number) => never = process.exit,
): Config {
	try {
		current = resolveConfig(values, { pluginSchemas: pluginEnvSchemas() });
	} catch (error) {
		if (!(error instanceof ConfigError)) throw error;
		reportConfigError(error);
		return exit(1);
	}
	logger.level = current.logLevel;
	setLogInstance(current.instanceId);
	const { zone, source } = current.timezone;
	logger.info(
		{ timezone: zone, timezoneSource: source },
		source === "TZ"
			? `Instance time zone ${zone} (from TZ)`
			: `Instance time zone ${zone} (system default; set TZ to choose one, and do so when running several instances)`,
	);
	logger.info(
		{ seoNoindex: current.seoNoindex ?? false },
		current.seoNoindex === undefined
			? "SEO_NOINDEX is not set: public pages may be indexed"
			: `SEO_NOINDEX is ${current.seoNoindex}`,
	);
	for (const warning of current.warnings) logger.warn(warning);
	return current;
}

/** The configuration validated by `startup()`. */
export function config(): Config {
	if (!current) throw new Error("config() was called before startup()");
	return current;
}
