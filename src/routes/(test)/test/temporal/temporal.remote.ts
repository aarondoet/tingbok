import { error } from "@sveltejs/kit";
import { query } from "$app/server";
import type * as v from "valibot";
import { Temporal } from "#lib/time/temporal.ts";
import { TemporalEcho } from "./temporal.schema.ts";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

function echo(input: v.InferOutput<typeof TemporalEcho>) {
	return {
		...input,
		// Proves the server received real Temporal instances, not strings.
		types: Object.values(input).map((value) => value.constructor.name),
		nextDay: input.plainDate.add({ days: 1 }),
		inBerlin: input.instant.toZonedDateTimeISO("Europe/Berlin"),
		later: input.instant.add(input.duration),
		server: Temporal.PlainTime.from("12:00"),
		marker: MARKER,
	};
}

/**
 * Test-only: echoes Temporal values to prove they cross a remote function in both directions.
 * No permission check: it exists only in development and e2e builds and has no data.
 */
export const echoTemporal = query(TemporalEcho, (input) =>
	__TEST_ROUTES__ ? echo(input) : error(404),
);
