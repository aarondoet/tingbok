import { error } from "@sveltejs/kit";
import { codeVersion, db } from "#lib/server/db/index.ts";
import { busMessageCounts, checkBus } from "#lib/server/bus/index.ts";
import { checkJobs } from "#lib/server/jobs/index.ts";
import { logger } from "#lib/server/log.ts";
import { bearerMatches, renderMetrics } from "#lib/server/metrics.ts";
import { checkReadiness } from "#lib/server/readiness.ts";
import { config } from "#lib/server/startup.ts";
import { checkStorage } from "#lib/server/storage/health.ts";
import { appVersion } from "#lib/server/version.ts";
import type { RequestHandler } from "./$types";

/**
 * Metrics in the Prometheus text format, for this instance. The endpoint exists only when
 * `METRICS_TOKEN` is set (otherwise 404), and it answers only a request that presents that token
 * as `Authorization: Bearer <token>` (otherwise 401).
 */
export const GET: RequestHandler = async ({ request }) => {
	const { metricsToken } = config();
	if (metricsToken === undefined) error(404, "Not found");
	if (
		!bearerMatches(request.headers.get("authorization"), metricsToken.reveal())
	) {
		return new Response("Unauthorized", {
			status: 401,
			headers: { "www-authenticate": 'Bearer realm="metrics"' },
		});
	}
	const readiness = await checkReadiness(
		db(),
		codeVersion(),
		logger,
		checkJobs,
		() => checkStorage(config().storage),
		checkBus,
	);
	return new Response(
		renderMetrics({
			version: appVersion,
			uptimeSeconds: process.uptime(),
			readiness,
			busMessages: busMessageCounts(),
		}),
		{
			headers: {
				"content-type": "text/plain; version=0.0.4; charset=utf-8",
				"cache-control": "no-store",
			},
		},
	);
};
