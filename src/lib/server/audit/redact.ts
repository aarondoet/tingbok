import { Secret } from "../config/secret.ts";

export { REDACTED } from "#lib/redaction.ts";
import { REDACTED } from "#lib/redaction.ts";

/** Words that mark a field as confidential wherever they occur in its name. */
const SECRET_WORDS = new Set([
	"apikey",
	"authorization",
	"cookie",
	"credential",
	"credentials",
	"key",
	"passphrase",
	"passwd",
	"password",
	"secret",
	"token",
]);

/** The words of a field name: `accessToken`, `access_token` and `access-token` give access, token. */
function words(name: string): string[] {
	return name
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter(Boolean);
}

/** Whether a field with this name holds something confidential. */
export function isSecretField(name: string): boolean {
	return words(name).some((word) => SECRET_WORDS.has(word));
}

/**
 * A copy of `value` fit for the audit log: every field whose name says it is confidential
 * (a password, secret, token, key, cookie, credential or authorization), and every `Secret`, is
 * replaced with `[redacted]`, at any depth.
 */
export function redact(value: unknown): unknown {
	if (value instanceof Secret) return REDACTED;
	if (Array.isArray(value)) return value.map(redact);
	if (value !== null && typeof value === "object" && isPlainObject(value)) {
		return Object.fromEntries(
			Object.entries(value).map(([name, field]) => [
				name,
				isSecretField(name) ? REDACTED : redact(field),
			]),
		);
	}
	return value;
}

function isPlainObject(value: object): boolean {
	const prototype: unknown = Object.getPrototypeOf(value);
	return prototype === Object.prototype || prototype === null;
}
