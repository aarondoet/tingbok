import { error } from "@sveltejs/kit";
import { query } from "$app/server";
import { remoteQuery } from "#lib/server/remote-functions.ts";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only: a remote function that needs a signed-in user (`core:session.manage`, so an anonymous
 * call answers the typed error `unauthenticated`, 401) and reports the user's current groups. It
 * takes no input, so it has no schema.
 */
export const whoami = __TEST_ROUTES__
	? remoteQuery({ permission: "core:session.manage" }, (_input, { event }) => {
			const { name, email, groups } = event.locals.user!;
			return { name, email, groups: [...groups].sort(), marker: MARKER };
		})
	: query(() => error(404));
