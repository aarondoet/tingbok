import { codeVersion, db } from "#lib/server/db/index.ts";
import { logger } from "#lib/server/log.ts";
import { checkBus } from "#lib/server/bus/index.ts";
import { checkJobs } from "#lib/server/jobs/index.ts";
import { checkReadiness } from "#lib/server/readiness.ts";
import { config } from "#lib/server/startup.ts";
import { checkStorage } from "#lib/server/storage/health.ts";
import type { RequestHandler } from "./$types";

/**
 * Readiness: 200 when this instance may take traffic, 503 otherwise (the database does not answer,
 * or its schema is outside the range this code supports). The body lists each check.
 */
export const GET: RequestHandler = async () => {
	const readiness = await checkReadiness(
		db(),
		codeVersion(),
		logger,
		checkJobs,
		() => checkStorage(config().storage),
		checkBus,
	);
	return Response.json(readiness, {
		status: readiness.status === "ready" ? 200 : 503,
		headers: { "cache-control": "no-store" },
	});
};
