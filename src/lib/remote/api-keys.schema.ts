/*
 * The API key forms. The client imports these schemas for `form.preflight`, so they hold
 * only Valibot schemas and types: no server imports.
 */
import * as v from "valibot";

/** The expiry choices of a new key: none, a number of days, or an explicit until date. */
export const EXPIRY_CHOICES = ["none", "30", "90", "365", "until"] as const;
export type ExpiryChoice = (typeof EXPIRY_CHOICES)[number];

/**
 * A new key. The permissions come as repeated checkbox values (none is refused by the handler, with a
 * message); the until date is read as text for the `until` choice (an empty field is none).
 */
export const CreateApiKey = v.object({
	name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
	scopes: v.optional(v.array(v.string()), []),
	expiry: v.picklist(EXPIRY_CHOICES),
	until: v.optional(v.string(), ""),
});
export type CreateApiKey = v.InferOutput<typeof CreateApiKey>;

/** Revokes one key. */
export const RevokeApiKey = v.object({
	keyId: v.pipe(v.string(), v.uuid()),
});
export type RevokeApiKey = v.InferOutput<typeof RevokeApiKey>;
