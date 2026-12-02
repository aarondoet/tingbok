import { error } from "@sveltejs/kit";
import type { PageServerLoad } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only: fails with the status in the path (`/test/error/403`), or with an unexpected
 * exception (`/test/error/crash`), so the e2e tests can see the error pages.
 */
export const load: PageServerLoad = ({ params }) => {
	if (!__TEST_ROUTES__) error(404);
	if (params.status === "crash") throw new Error(`${MARKER}: crash`);
	error(Number(params.status), MARKER);
};
