import { hkdfSync } from "node:crypto";

/**
 * Derives a purpose-specific key from `SETTINGS_ENCRYPTION_KEY` with HKDF-SHA256, so one
 * configured key yields independent keys for each use (`info` names the use). Returns 32 bytes as
 * base64url text, for libraries that take a secret string.
 */
export function deriveKeyText(key: Uint8Array, info: string): string {
	return Buffer.from(
		hkdfSync("sha256", key, new Uint8Array(0), info, 32),
	).toString("base64url");
}
