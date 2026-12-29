/**
 * Authentication with better-auth: sign-in only through the configured OpenID Connect provider
 * (there is no password or other credential sign-in), sessions in the database (valid on every
 * instance; no cookie cache, so ending a session takes effect everywhere at once), and better-auth's
 * rate limiter counting in the database, so the limits hold across instances.
 */
import { betterAuth } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { DEFAULT_LOCALE } from "#lib/i18n/locales.ts";
import type { Config } from "../config.ts";
import type { Database } from "../db/index.ts";
import * as schema from "../db/schema/index.ts";
import { type Logger, logger } from "../log.ts";
import {
	anonymousLocale,
	LOCALE_COOKIE,
	localeCookieOptions,
} from "../i18n.ts";
import { createConfirmation } from "./confirm.ts";
import { emitLogin, type LoginGate, type LoginListener } from "./events.ts";
import {
	createGroups,
	GROUPS_PROVIDER_ID,
	type GroupsOptions,
	tokenCipher,
} from "./groups.ts";
import { createProvider } from "./provider.ts";
import {
	LOGIN_REFUSED_COOKIE,
	loginPath,
	loginRefusedOptions,
	MAX_REFUSAL,
	returnPath,
} from "./redirect.ts";

/** The provider id, part of the redirect URI `<PUBLIC_URL>/api/auth/callback/oidc`. */
export const PROVIDER_ID = GROUPS_PROVIDER_ID;

/** Where a sign-in ends whose groups claim was missing: a page that explains it once. */
export const NO_GROUPS_PATH = "/no-groups";
/** Where better-auth's own endpoints are served. */
export const AUTH_BASE_PATH = "/api/auth";

/**
 * better-auth's endpoints for signing in with a password or an email link, and for managing
 * passwords and email addresses. Neither sign-in method is configured; disabling the paths makes
 * them answer 404 instead of an error that reveals they exist.
 */
export const CREDENTIAL_PATHS = [
	"/sign-in/email",
	"/sign-up/email",
	"/verify-password",
	"/change-password",
	"/request-password-reset",
	"/reset-password",
	"/reset-password/:token",
	"/change-email",
	"/send-verification-email",
	"/verify-email",
];

/**
 * The only better-auth endpoints served over HTTP under `AUTH_BASE_PATH` (better-auth's names, with
 * `:name` for a path segment). Every other path there is left to the app, which answers 404, so an
 * endpoint better-auth adds in a later version stays closed until it is listed here. The app itself
 * calls the endpoints it needs on the server (`auth().api`, or `auth().handler` with a request it
 * builds, as `/auth/sign-in` does), which this list does not restrict.
 *
 * To serve another endpoint, add its path here, test it, and record why in `docs/decisions.md`.
 * `handleAuth` audits every answer of these endpoints that carries an error as a failed sign-in,
 * so a new endpoint that is not a sign-in callback must be left out of that.
 */
export const HTTP_ENDPOINTS: readonly string[] = [
	// The provider sends the browser back here after signing in.
	"/callback/:id",
];

/** Whether `path` (below `AUTH_BASE_PATH`, e.g. `/callback/oidc`) is one of the `endpoints`. */
export function isHttpEndpoint(
	path: string,
	endpoints: readonly string[] = HTTP_ENDPOINTS,
): boolean {
	const segments = path.split("/");
	return endpoints.some((endpoint) => {
		const pattern = endpoint.split("/");
		return (
			pattern.length === segments.length &&
			pattern.every((part, i) =>
				part.startsWith(":") ? segments[i] !== "" : part === segments[i],
			)
		);
	});
}

type AuthOptions = {
	config: Pick<Config, "publicUrl" | "auth" | "settingsEncryptionKey">;
	db: Database;
	/** Receives every successful sign-in; by default the `auth.login` hook. */
	onLogin?: LoginListener;
	/** Asks the plugins before a session is created; the reason of the one that refuses, in a language. */
	refuseLogin?: LoginGate;
	/** The locales a new user's language is chosen from (default: the available locales). */
	locales?: string[];
	log?: Pick<Logger, "debug" | "info" | "warn" | "error">;
	/** Overrides for the groups snapshot (tests: the clock, the events, the provider). */
	groups?: Partial<Omit<GroupsOptions, "db" | "config" | "client" | "cipher">>;
};

export function createAuth({
	config,
	db,
	onLogin = emitLogin,
	refuseLogin = async () => undefined,
	locales,
	log = logger,
	groups: groupOptions = {},
}: AuthOptions) {
	const secure = new URL(config.publicUrl).protocol === "https:";
	const auth = betterAuth({
		appName: "Tingbok",
		baseURL: config.publicUrl,
		basePath: AUTH_BASE_PATH,
		secret: config.auth.secret.reveal(),
		database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
		emailAndPassword: { enabled: false },
		// A second line behind HTTP_ENDPOINTS: closed even to requests the app builds itself.
		disabledPaths: CREDENTIAL_PATHS,
		// Where a failed sign-in ends when better-auth cannot tell where it started (for example an
		// invalid `state`): the sign-in page, which shows that signing in failed.
		onAPIError: { errorURL: "/login" },
		user: {
			additionalFields: {
				// Set when the account is created (`databaseHooks` below; the default only satisfies
				// better-auth's check before that hook runs); never taken from the provider's profile.
				locale: {
					type: "string",
					required: true,
					input: false,
					defaultValue: DEFAULT_LOCALE,
				},
			},
		},
		session: { cookieCache: { enabled: false } },
		account: { encryptOAuthTokens: true },
		rateLimit: { enabled: true, storage: "database" },
		advanced: {
			useSecureCookies: secure,
			cookiePrefix: "tingbok",
			// UUIDv7 from the database (`id()` columns).
			database: { generateId: false },
			// The app replaces this header with the address adapter-node determined (handle.ts).
			ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
		},
		logger: {
			level: "info",
			log: (level, message, ...args) =>
				log[level]({ args, source: "better-auth" }, message),
		},
		plugins: [
			genericOAuth({
				config: [
					{
						providerId: PROVIDER_ID,
						discoveryUrl: `${config.auth.issuer}/.well-known/openid-configuration`,
						requireIdTokenVerification: true,
						clientId: config.auth.clientId,
						clientSecret: config.auth.clientSecret.reveal(),
						scopes: config.auth.scopes,
						pkce: true,
						// Signing out ends the app's session only.
						disableProviderLogout: true,
					},
				],
			}),
		],
		databaseHooks: {
			user: {
				create: {
					// A new user's language is the one the sign-in was made in.
					before: async (user, ctx) => ({
						data: {
							...user,
							locale: anonymousLocale(new Headers(ctx?.headers), locales),
						},
					}),
				},
			},
			session: {
				create: {
					// A plugin may refuse the sign-in. The sign-in page shows its reason, which travels in a
					// cookie: in the address, anybody could put a text of their own on the page.
					before: async (session, ctx) => {
						const locale = anonymousLocale(new Headers(ctx?.headers), locales);
						const reason = await refuseLogin(session.userId, locale);
						if (reason === undefined || ctx === null)
							return reason === undefined;
						ctx.setCookie(
							LOGIN_REFUSED_COOKIE,
							reason.slice(0, MAX_REFUSAL),
							loginRefusedOptions(secure),
						);
						throw ctx.redirect(loginPath("/", "refused"));
					},
					// Sessions are created only by signing in.
					after: async (session) => {
						await onLogin({ userId: session.userId, sessionId: session.id });
					},
				},
			},
		},
		hooks: {
			// At sign-in the language cookie follows the user's setting, so pages shown before the
			// session is read (and after signing out) keep the language.
			// After signing in through the provider, the groups snapshot is written from its tokens
			// (a sign-in whose groups claim was missing ends on a page that explains it).
			after: createAuthMiddleware(async (ctx) => {
				const created = ctx.context.newSession;
				if (!created) return;
				const locale: string = created.user.locale;
				ctx.setCookie(LOCALE_COOKIE, locale, localeCookieOptions(secure));
				let claim;
				try {
					claim = await groups.syncAtSignIn(created.user.id);
				} catch (error) {
					// The next request refreshes the snapshot.
					log.error(
						{ err: error, userId: created.user.id },
						"The groups could not be read at sign-in",
					);
					return;
				}
				if (claim.kind === "missing") {
					const to = returnPath(ctx.context.responseHeaders?.get("location"));
					const query =
						to === "/" ? "" : `?${new URLSearchParams({ redirect: to })}`;
					throw ctx.redirect(`${NO_GROUPS_PATH}${query}`);
				}
			}),
		},
	});
	const client = {
		clientId: config.auth.clientId,
		clientSecret: config.auth.clientSecret.reveal(),
	};
	const provider = createProvider({
		issuer: config.auth.issuer,
		clientId: config.auth.clientId,
	});
	const groups = createGroups({
		db,
		config: config.auth.groups,
		client,
		provider,
		cipher: tokenCipher(() => auth.$context),
		log,
		...groupOptions,
	});
	const confirmation = createConfirmation({
		db,
		provider,
		client,
		redirectUri: new URL(
			`${AUTH_BASE_PATH}/callback/${PROVIDER_ID}`,
			config.publicUrl,
		).href,
		key: config.settingsEncryptionKey.reveal(),
	});
	return Object.assign(auth, { groups, confirmation });
}

export type Auth = ReturnType<typeof createAuth>;
