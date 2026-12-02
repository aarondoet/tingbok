// See https://svelte.dev/docs/kit/types#app.d.ts
import type { I18nContext } from "#lib/i18n/runtime.ts";

declare global {
	/** The package.json version, inlined at build time. */
	const __APP_VERSION__: string;
	/** True in development and in builds for the e2e tests (`TINGBOK_TEST_ROUTES=1`). */
	const __TEST_ROUTES__: boolean;

	namespace App {
		// interface Error {}
		interface Locals {
			/** The request's locale and active message sources (set by the locale strategy). */
			i18n: Omit<I18nContext, "timeZone">;
			/** The zone instants are shown in for this request (from `getTimezone()`). */
			timeZone: string;
			/** The signed-in user; set by authentication. Only the language is read so far. */
			user?: { id: string; locale: string | null };
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
