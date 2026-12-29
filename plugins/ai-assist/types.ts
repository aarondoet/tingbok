/* The plain values that the browser and the server share. This file imports nothing. */

/** The block that holds a text written by AI until somebody has checked it. */
export const BLOCK_LANG = "ai-text";

/** The control of the administrators' notice. */
export const NOTICE_WIDGET = "tingbok:ai-assist/notice";

/** What a suggestion was written from. */
export const SOURCES = ["transcript", "notes"] as const;
export type Source = (typeof SOURCES)[number];

export const NAME_MAX = 100;
export const ADDRESS_MAX = 2000;
export const SECRET_MAX = 1000;
export const MODEL_MAX = 200;
export const SERVICES_MAX = 20;
export const NOTICE_MAX = 4000;
export const INSTRUCTIONS_MAX = 2000;

/** The recordings of one protocol, for a meeting with breaks. */
export const RECORDINGS_MAX = 10;
/** The browser cuts a recording into parts of this length. */
export const PART_SECONDS = 600;
/** Ten hours. */
export const PARTS_MAX = 60;
/** A part is sent in pieces below the 512 KiB that a server takes by default. */
export const PIECE_BYTES = 400 * 1024;
/** Services take files of 25 MB. A part without compression has 19. */
export const PIECES_MAX = 60;

/** Texts and recordings are gone after this long at the latest. */
export const KEEP_DAYS = 30;

/** What the browser makes of a part: Opus in Ogg, or PCM where it cannot compress. */
export const PART_TYPES = ["audio/ogg", "audio/wav"] as const;
export type PartType = (typeof PART_TYPES)[number];
