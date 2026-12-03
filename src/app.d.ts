// See https://svelte.dev/docs/kit/types#app.d.ts
import type { ErrorCode } from "#lib/errors.ts";
import type { I18nContext } from "#lib/i18n/runtime.ts";

declare global {
	/** The package.json version, inlined at build time. */
	const __APP_VERSION__: string;
	/** True in development and in builds for the e2e tests (`TINGBOK_TEST_ROUTES=1`). */
	const __TEST_ROUTES__: boolean;

	namespace App {
		interface Error {
			/** Set on typed errors (`raise(code)`); `message` is then in the request's language. */
			code?: ErrorCode;
		}
		interface Locals {
			/** The request's locale and active message sources (set by the locale strategy). */
			i18n: Omit<I18nContext, "timeZone">;
			/** The zone instants are shown in for this request (from `getTimezone()`). */
			timeZone: string;
			/**
			 * The signed-in user (set by authentication before the locale strategy runs). `groups` is the
			 * user's current group snapshot from the identity provider; only the permission policy
			 * looks at it.
			 */
			user?: {
				id: string;
				name: string;
				email: string;
				locale: string;
				groups: ReadonlySet<string>;
			};
			/** The signed-in user's session. */
			session?: { id: string };
		}
		interface PageData {
			/**
			 * The page's title without the site name, as a message (resolved when the frame renders,
			 * in the page's locale). Set it from the page's universal load.
			 */
			title?: () => string;
		}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
