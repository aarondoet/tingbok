/*
 * The endpoint secrets at rest (§8.7): AES-256-GCM, sealed with a key derived from the settings key and
 * bound to the endpoint's id, so a sealed secret copied to another endpoint does not open. The secret
 * is never returned after it was shown once.
 */
import {
	openSecret,
	sealSecret,
} from "../../plugin-runtime/settings-secrets.ts";

function place(endpointId: string): string {
	return `webhook:${endpointId}`;
}

/** Seals an endpoint's secret for storage. `iv` is random unless a test injects one. */
export function sealWebhookSecret(
	key: Uint8Array,
	endpointId: string,
	secret: string,
	iv?: Uint8Array,
): string {
	return sealSecret(key, secret, place(endpointId), iv);
}

/** Opens a stored secret; throws `SecretOpenError` when the key, the place or the text is wrong. */
export function openWebhookSecret(
	key: Uint8Array,
	endpointId: string,
	sealed: string,
): string {
	return openSecret(key, sealed, place(endpointId));
}
