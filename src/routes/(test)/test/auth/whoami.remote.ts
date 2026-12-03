import { error } from "@sveltejs/kit";
import { query } from "$app/server";
import { requireUser } from "#lib/server/auth/require.ts";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only: a remote function protected by `requireUser()`, which answers 401 without a
 * session. It takes no input, so it has no schema.
 */
export const whoami = query(() => {
	if (!__TEST_ROUTES__) error(404);
	const { name, email } = requireUser();
	return { name, email, marker: MARKER };
});
