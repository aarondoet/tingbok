/*
 * The public text of a protocol's source, as publishing stores it. Tests of official plugins read it here,
 * because a plugin's files may not import the host's code.
 */
export { redactInternal as publicTextOf } from "#lib/syntax/access.ts";
