import { HANDLE_PATTERN } from "./schema.ts";

const FORM = new RegExp(HANDLE_PATTERN);

/** The most characters a handle has. */
export const MAX_HANDLE_LENGTH = 32;

/** Whether a text has the form of a handle (lower-case already). */
export function isHandle(text: string): boolean {
	return FORM.test(text);
}

/**
 * A handle derived from a name: lower-case, anything outside letters, digits, dots, hyphens and
 * underscores becomes a hyphen, the ends are trimmed to letters or digits and the result is cut to
 * leave `reserve` characters for a collision suffix. A name with nothing usable gives `user`.
 */
export function slug(text: string, reserve = 0): string {
	const cleaned = text
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, "-")
		.replace(/^[^a-z0-9]+/, "");
	const cut = cleaned
		.slice(0, MAX_HANDLE_LENGTH - reserve)
		.replace(/[^a-z0-9]+$/, "");
	return cut === "" ? "user" : cut;
}

/** The handle a new account's member gets: the username, else the part of the email before the `@`. */
export function handleBaseOf(user: {
	username?: string | undefined;
	email: string;
}): string {
	return user.username?.trim() || user.email.split("@")[0] || "";
}

/** The candidates for a base, in order: `jane`, `jane-2`, `jane-3`, … (`limit` of them). */
export function* handleCandidates(
	base: string,
	limit = 1000,
): Generator<string> {
	const first = slug(base);
	yield first;
	for (let n = 2; n <= limit; n += 1) {
		const suffix = `-${n}`;
		yield `${slug(base, suffix.length)}${suffix}`;
	}
}
