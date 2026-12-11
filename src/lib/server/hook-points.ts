/*
 * How core's operations fire their hook points (P6-8). An operation takes a `CoreHooks` (the
 * instance's `hookEngine.core`, or an engine of a test) and calls:
 *
 * - `runBefore` before it writes: the handlers' patches come back merged into the payload, and a
 *   `HookAbort` becomes the typed error `hook-aborted` (409) carrying the plugin's reason;
 * - `hooks.run(point, payload, { tx })` inside its transaction for the `after` point, which records
 *   the event in the outbox, so plugins see it after commit, at least once.
 */
import { error } from "@sveltejs/kit";
import { HookAbort, type Hooks } from "@tingbok/plugin-sdk";
import { ERROR_STATUS } from "#lib/errors.ts";

/** What an operation needs of the hook engine. */
export type CoreHooks = Pick<Hooks, "run">;

type BeforePoint = Parameters<Hooks["before"]>[0];

/** Runs a `before` point; returns the patched payload, or ends the request when a handler vetoes. */
export async function runBefore<Payload extends object>(
	hooks: CoreHooks,
	point: BeforePoint,
	payload: Payload,
): Promise<Payload> {
	try {
		return (await (hooks.run as (p: unknown, d: unknown) => Promise<unknown>)(
			point,
			payload,
		)) as Payload;
	} catch (caught) {
		if (!(caught instanceof HookAbort)) throw caught;
		error(ERROR_STATUS["hook-aborted"], {
			code: "hook-aborted",
			message: caught.reason(),
		});
	}
}
