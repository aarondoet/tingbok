/**
 * The states of a `stored_file` row (SPEC §3.6 A5). `pending`: reserved, its bytes may not be
 * written yet. `committed`: the bytes are in storage and a business row links them. `deleting`:
 * the row is being removed; the cleanup job removes the object first, then the row.
 */
export const STORED_FILE_STATES = ["pending", "committed", "deleting"] as const;

export type StoredFileState = (typeof STORED_FILE_STATES)[number];
