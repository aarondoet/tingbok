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

const Locale = (max: number) => v.pipe(v.string(), v.trim(), v.maxLength(max));

/** The site settings form: the name and the texts of the two core locales (an empty text is none). */
export const SaveSeoSettings = v.object({
	siteName: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
	descriptionEn: Locale(300),
	descriptionDe: Locale(300),
	imageAltEn: Locale(300),
	imageAltDe: Locale(300),
});
export type SaveSeoSettings = v.InferOutput<typeof SaveSeoSettings>;

/** Removes the share image or the favicon. */
export const RemoveSeoAsset = v.object({
	part: v.picklist(["image", "favicon"]),
});
export type RemoveSeoAsset = v.InferOutput<typeof RemoveSeoAsset>;
