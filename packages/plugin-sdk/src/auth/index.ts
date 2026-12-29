import type { Temporal } from "../time/index.ts";

/** Authentication helpers available to a plugin through `ctx.auth`. */
export interface Auth {
	/** Reads a user's saved language for mail and other user-addressed output. */
	localeOf(userId: string): Promise<string>;
	/**
	 * Until when the user the plugin acts for has confirmed, in the browser that sends this request, that it is them:
	 * they signed in again at the identity provider within the last minutes. Ask in the action that needs the proof,
	 * such as a signature. `undefined` when they have not, and for everybody but a signed-in user: a job, a hook, the
	 * system or an API key can never confirm.
	 */
	confirmedUntil(): Promise<Temporal.Instant | undefined>;
}

/**
 * The page where whoever is signed in confirms that it is them, by signing in again. It leads back to `returnTo`, a
 * path on this site, and works without JavaScript. Afterwards `ctx.auth.confirmedUntil` answers.
 */
export function confirmPath(returnTo: string): string {
	return `/confirm?${new URLSearchParams({ redirect: returnTo })}`;
}
