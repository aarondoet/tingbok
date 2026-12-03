import * as v from "valibot";

/**
 * The form that signs the user out on every other browser. It has no fields: the confirmation
 * dialog asks first (with JavaScript), and the server knows which session to keep.
 */
export const EndOtherSessions = v.object({});
