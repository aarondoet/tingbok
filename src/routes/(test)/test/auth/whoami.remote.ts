import { error } from "@sveltejs/kit";
import { query } from "$app/server";
import { requireUser } from "#lib/server/auth/require.ts";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only: a remote function protected by `requireUser()`, which answers 401 without a
 * session, and reports the user's current groups. It takes no input, so it has no schema.
 */
function who() {
	const { name, email, groups } = requireUser();
	return { name, email, groups: [...groups].sort(), marker: MARKER };
}

export const whoami = query(() => (__TEST_ROUTES__ ? who() : error(404)));
