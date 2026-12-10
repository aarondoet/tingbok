/*
 * The meeting type values that the client and the server share (no server imports here: the
 * client imports the form schemas, which import this file).
 */

/** Whether search engines may index a page: the setting of a meeting type or of a protocol (§10.9). */
export const INDEXING_VALUES = ["inherit", "index", "noindex"] as const;
export type Indexing = (typeof INDEXING_VALUES)[number];

/** The four access levels of a meeting type, lowest first. */
export const ACCESS_LEVELS = [
	"public",
	"internal",
	"editorial",
	"manage",
] as const;
export type AccessLevelName = (typeof ACCESS_LEVELS)[number];

/** The short name: 1 to 16 letters, digits and hyphens, any case (§5.1). */
export const SHORT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,15}$/;

/** The front-matter key of a declared field: a letter, then letters, digits, `_` or `-`. */
export const FIELD_KEY_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;

/** The name of a meeting type: 1 to 80 characters (§5.1). */
export const NAME_LENGTH = { min: 1, max: 80 } as const;
