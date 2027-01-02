/*
 * The reference to a meeting type, apart from the schemas of its form: those read the rules of every
 * plugin, which the page of a type does not need to load.
 */
import * as v from "valibot";

/** The type a form or command acts on. */
export const MeetingTypeRef = v.object({ id: v.pipe(v.string(), v.uuid()) });
export type MeetingTypeRef = v.InferOutput<typeof MeetingTypeRef>;
