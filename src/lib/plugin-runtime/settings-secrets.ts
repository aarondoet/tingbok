/*
 * Encryption of secret settings at rest (SPEC §8.7, ADR 0037): AES-256-GCM with the key from
 * `SETTINGS_ENCRYPTION_KEY`. A sealed value is text: `v1:<iv>:<tag>:<ciphertext>`, each part
 * base64url. The associated data binds it to its place (plugin, scope, scope id and field path), so a
 * value copied to another setting does not open.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/** A sealed value that does not open: the key, the place or the text is wrong. */
export class SecretOpenError extends Error {
	constructor() {
		super("A stored secret setting cannot be decrypted");
		this.name = "SecretOpenError";
	}
}

function checkKey(key: Uint8Array): void {
	if (key.byteLength !== KEY_BYTES) {
		throw new RangeError("The settings key must be 32 bytes");
	}
}

/** Encrypts `plaintext`. `iv` is random unless a test injects one. */
export function sealSecret(
	key: Uint8Array,
	plaintext: string,
	associatedData: string,
	iv: Uint8Array = randomBytes(IV_BYTES),
): string {
	checkKey(key);
	const cipher = createCipheriv("aes-256-gcm", key, iv, {
		authTagLength: TAG_BYTES,
	});
	cipher.setAAD(Buffer.from(associatedData, "utf8"));
	const body = Buffer.concat([
		cipher.update(plaintext, "utf8"),
		cipher.final(),
	]);
	return [
		VERSION,
		Buffer.from(iv).toString("base64url"),
		cipher.getAuthTag().toString("base64url"),
		body.toString("base64url"),
	].join(":");
}

/** Decrypts a sealed value. Throws `SecretOpenError` for any mismatch. */
export function openSecret(
	key: Uint8Array,
	sealed: string,
	associatedData: string,
): string {
	checkKey(key);
	const [version, iv, tag, body] = sealed.split(":");
	if (
		version !== VERSION ||
		iv === undefined ||
		tag === undefined ||
		body === undefined
	) {
		throw new SecretOpenError();
	}
	try {
		const decipher = createDecipheriv(
			"aes-256-gcm",
			key,
			Buffer.from(iv, "base64url"),
			{ authTagLength: TAG_BYTES },
		);
		decipher.setAAD(Buffer.from(associatedData, "utf8"));
		decipher.setAuthTag(Buffer.from(tag, "base64url"));
		return Buffer.concat([
			decipher.update(Buffer.from(body, "base64url")),
			decipher.final(),
		]).toString("utf8");
	} catch {
		throw new SecretOpenError();
	}
}
