import { error } from "@sveltejs/kit";
import { form } from "$app/server";
import type * as v from "valibot";
import { ExampleForm } from "./form.schema.ts";

/** Marks test-only code; a build without test routes must not contain it (scripts/check-no-test-routes.ts). */
const MARKER = "tingbok-test-route";

function save(input: v.InferOutput<typeof ExampleForm>) {
	return { saved: input, marker: MARKER };
}

/**
 * Test-only: the controls' example form. Validates with Valibot and returns what it received.
 * No permission check: it exists only in development and e2e builds and stores nothing.
 */
export const exampleForm = form(ExampleForm, (input) =>
	__TEST_ROUTES__ ? save(input) : error(404),
);
