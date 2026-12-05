import { error, json } from "@sveltejs/kit";
import { rateLimit } from "#lib/server/ratelimit/index.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only: counts one request for `?key=` against a limit of 4 per hour and answers the decision.
 * The multi-instance test sends requests to two instances and expects the limit to hold across them.
 */
async function count(url: URL) {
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
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `count()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? count(url) : error(404);
