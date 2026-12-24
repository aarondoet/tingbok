import { error, json } from "@sveltejs/kit";
import { registrations } from "#lib/plugin-runtime/instance.ts";
import type { RequestHandler } from "./$types";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

/**
 * Test-only. Works on a run of `builtin:retention` on this very instance and answers when the job has ended. The
 * queue would give a waiting job to one instance only, so a test could not make two of them work at once.
 */
async function handle() {
	const job = registrations
		.jobDefinitions()
		.find(({ name }) => name === "builtin:retention/run");
	if (job === undefined) return error(500, "builtin:retention is not running");
	await job.handler({} as never, undefined as never);
	return json({ ok: true, marker: MARKER });
}

/** `__TEST_ROUTES__` is the constant `false` in other builds, so the bundler drops `handle()` and the marker. */
export const GET: RequestHandler = () =>
	__TEST_ROUTES__ ? handle() : error(404);
