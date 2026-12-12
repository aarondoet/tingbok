/*
 * The search-engine forms. The client imports these schemas for `form.preflight`, so they hold only
 * Valibot schemas and types: no server imports.
 */
import * as v from "valibot";

/** The three values of a protocol's or a meeting type's `indexing`. */
export const INDEXING_CHOICES = ["inherit", "index", "noindex"] as const;

/** A protocol's "Search engines" choice. */
export const SetProtocolIndexing = v.object({
	protocolId: v.pipe(v.string(), v.uuid()),
	indexing: v.picklist(INDEXING_CHOICES),
});
export type SetProtocolIndexing = v.InferOutput<typeof SetProtocolIndexing>;
