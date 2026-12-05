import { error, json } from "@sveltejs/kit";
import { rateLimit } from "#lib/server/ratelimit/index.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only: counts one request for `?key=` against a limit of 4 per hour and answers the decision.
 * The multi-instance test sends requests to two instances and expects the limit to hold across them.
 */
export const GET: RequestHandler = async ({ url }) => {
	if (!__TEST_ROUTES__) error(404);
	const key = url.searchParams.get("key") ?? "";
	const decision = await rateLimit({
		key: `test:${key}`,
		limit: 4,
		windowSeconds: 3600,
	});
	return json({
		allowed: decision.allowed,
		count: decision.count,
		marker: MARKER,
	});
};
