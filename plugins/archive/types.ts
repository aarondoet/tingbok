/* The plain values that the browser and the server share. This file imports nothing. */

/** The services a target can be: a folder on a WebDAV server, or Paperless-ngx. */
export const KINDS = ["webdav", "paperless"] as const;
export type Kind = (typeof KINDS)[number];

/** Which PDF a target gets: the public one, or the complete one with the internal parts. */
export const VERSIONS = ["public", "complete"] as const;
export type Version = (typeof VERSIONS)[number];

/** What happens to the earlier file when a protocol is corrected. */
export const CORRECTIONS = ["keep", "replace"] as const;
export type Correction = (typeof CORRECTIONS)[number];

/** When a protocol goes to the archive. `signed` sends the signed PDF. */
export const MOMENTS = ["published", "approved", "signed"] as const;
export type Moment = (typeof MOMENTS)[number];

/** `failed` is final until somebody sends the file again. */
export const STATES = ["queued", "sent", "failed"] as const;
export type State = (typeof STATES)[number];

/** Where the protocols of a meeting type go, and when. */
export type Subscription = { target: string; moment: Moment };

/** What a pattern may hold. */
export const PLACEHOLDERS = [
	"type",
	"year",
	"month",
	"date",
	"protocol",
] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/** What a new target starts with. */
export const FOLDER_DEFAULT = "{type}/{year}";
export const FILE_DEFAULT = "{date} {type}";

export const NAME_MAX = 100;
export const ADDRESS_MAX = 2000;
export const SECRET_MAX = 1000;
export const PATTERN_MAX = 200;
export const TAGS_MAX = 20;
export const TARGETS_MAX = 20;
