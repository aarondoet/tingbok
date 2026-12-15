import { error, json } from "@sveltejs/kit";
import { eq } from "drizzle-orm";
import { db } from "#lib/server/db/index.ts";
import { protocol } from "#lib/server/db/schema/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only. `?protocol=<id>` locks the protocol's agenda now, as the lock rule action does, without
 * touching any open page: the e2e tests use it to lock an agenda that an editor still shows unlocked.
 */
async function lock(url: URL) {
	const id = url.searchParams.get("protocol") ?? "";
	const updated = await db()
		.update(protocol)
		.set({ agendaLockedAt: Temporal.Now.instant() })
		.where(eq(protocol.id, id))
		.returning({ id: protocol.id });
	if (updated.length === 0) error(404);
	return json({ id, marker: MARKER });
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `lock()` and the marker. */
export const GET: RequestHandler = ({ url }) =>
	__TEST_ROUTES__ ? lock(url) : error(404);
