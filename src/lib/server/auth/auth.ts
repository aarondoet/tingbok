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
import { emitLogin, type LoginListener } from "./events.ts";

/** The provider id, part of the redirect URI `<PUBLIC_URL>/api/auth/callback/oidc`. */
export const PROVIDER_ID = "oidc";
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

type AuthOptions = {
	config: Pick<Config, "publicUrl" | "auth">;
	db: Database;
	/** Receives every successful sign-in; by default the `auth.login` hook. */
	onLogin?: LoginListener;
	/** The locales a new user's language is chosen from (default: the available locales). */
	locales?: string[];
	log?: Pick<Logger, "debug" | "info" | "warn" | "error">;
};

export function createAuth({
	config,
	db,
	onLogin = emitLogin,
	locales,
	log = logger,
}: AuthOptions) {
	const secure = new URL(config.publicUrl).protocol === "https:";
	return betterAuth({
		appName: "Tingbok",
		baseURL: config.publicUrl,
		basePath: AUTH_BASE_PATH,
		secret: config.auth.secret.reveal(),
		database: drizzleAdapter(db, { provider: "pg", schema, transaction: true }),
		emailAndPassword: { enabled: false },
		disabledPaths: CREDENTIAL_PATHS,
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
			after: createAuthMiddleware(async (ctx) => {
				const created = ctx.context.newSession;
				if (created) {
					const locale: string = created.user.locale;
					ctx.setCookie(LOCALE_COOKIE, locale, localeCookieOptions(secure));
				}
			}),
		},
	});
}

export type Auth = ReturnType<typeof createAuth>;
