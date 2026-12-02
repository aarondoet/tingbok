import { error } from "@sveltejs/kit";
import { form } from "$app/server";
import { DeleteThing } from "./confirm.schema.ts";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only: a "critical action" behind a confirmation. Deletes nothing; returns the name.
 * No permission check: it exists only in development and e2e builds and stores nothing.
 */
export const deleteThing = form(DeleteThing, ({ name }) =>
	__TEST_ROUTES__ ? { deleted: name, marker: MARKER } : error(404),
);
