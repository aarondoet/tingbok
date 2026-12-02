import * as v from "valibot";

/** Test-only: the name of the thing to delete. */
export const DeleteThing = v.object({ name: v.pipe(v.string(), v.nonEmpty()) });
