/* What the rules engine works with on this instance, read when a job or a plugin uses it (after startup). */
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { pluginRunning } from "#lib/plugin-runtime/live.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { getTimezone } from "#lib/time/timezone.ts";
import { db } from "../db/index.ts";
import { jobs } from "../jobs/index.ts";
import { logger } from "../log.ts";
import type { RulesDeps } from "./engine.ts";

export const instanceRulesDeps = (): RulesDeps => ({
	database: db(),
	hooks: hookEngine.core,
	jobs: jobs(),
	clock: () => Temporal.Now.instant(),
	zone: getTimezone,
	running: pluginRunning,
	log: logger,
});
