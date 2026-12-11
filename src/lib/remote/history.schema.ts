/*
 * The history forms (P5-11). The client imports these schemas for `form.preflight`, so they hold only
 * Valibot schemas and types: no server imports.
 */
import * as v from "valibot";

/** The longest name of a saved version. */
export const VERSION_LABEL_MAX = 120;

/** Saves the current text of a protocol as a named version. */
export const NameVersion = v.object({
	protocolId: v.pipe(v.string(), v.uuid()),
	label: v.pipe(
		v.string(),
		v.trim(),
		v.minLength(1),
		v.maxLength(VERSION_LABEL_MAX),
	),
});
export type NameVersion = v.InferOutput<typeof NameVersion>;

/** Restores the text of an earlier version with a new update. */
export const RestoreVersion = v.object({
	protocolId: v.pipe(v.string(), v.uuid()),
	versionId: v.pipe(v.string(), v.uuid()),
});
export type RestoreVersion = v.InferOutput<typeof RestoreVersion>;
