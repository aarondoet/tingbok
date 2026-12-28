/**
 * Signing in again to confirm a step that needs proof of who is at the computer, such as a signature
 * (ADR 0097). The browser is sent to the identity provider with `prompt=login` and `max_age=0` and comes back
 * to the same callback as after signing in, so the operator registers no further address. The ID token must be
 * about the user of this session and say when they signed in (`auth_time`); then the session notes the time.
 *
 * No new session starts, and the groups and tokens of the present one stay as they are. What belongs to an
 * attempt (state, nonce, PKCE verifier) is sealed in a cookie, so any instance can finish it.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import {
	authorizationCodeRequest,
	createAuthorizationURL,
} from "better-auth/oauth2";
import { and, eq } from "drizzle-orm";
import * as v from "valibot";
import {
	openSecret,
	sealSecret,
} from "#lib/plugin-runtime/settings-secrets.ts";
import { dateFromInstant, instantFromDate } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Database } from "../db/client.ts";
import { session } from "../db/schema/index.ts";
import { serverFetch } from "../http/fetch.ts";
import { GROUPS_PROVIDER_ID } from "./groups.ts";
import type { Provider } from "./provider.ts";
import type { ConfirmProblem } from "./redirect.ts";

/** How long a confirmation counts. */
export const CONFIRMED_FOR = { minutes: 5 };
/** How long an attempt may take at the provider. */
export const ATTEMPT_SECONDS = 600;
/** How far the provider's clock may be behind this one. */
const CLOCK_LEEWAY = { seconds: 60 };

export const CONFIRM_COOKIE = "tingbok.confirm";
const SEALED_FOR = "auth-confirm";

const Attempt = v.object({
	state: v.string(),
	nonce: v.string(),
	verifier: v.string(),
	sessionId: v.string(),
	to: v.string(),
	startedAt: v.string(),
});
type Attempt = v.InferOutput<typeof Attempt>;

/** Whoever is signed in, in this session. */
export type ConfirmingUser = {
	userId: string;
	email: string;
	sessionId: string;
};

export type ConfirmDeps = {
	db: Database;
	provider: Pick<
		Provider,
		"authorizationEndpoint" | "tokenEndpoint" | "verify"
	>;
	client: { clientId: string; clientSecret: string };
	/** The callback registered at the provider. */
	redirectUri: string;
	/** Seals the cookie. */
	key: Uint8Array;
	clock?: () => Temporal.Instant;
	fetch?: typeof serverFetch;
};

export type ConfirmOutcome = {
	/** The page to go on to. */
	to: string;
	problem?: ConfirmProblem;
	/** What went wrong, for the log. */
	detail?: string;
};

export type Confirmation = ReturnType<typeof createConfirmation>;

class ConfirmError extends Error {
	readonly problem: ConfirmProblem;
	constructor(problem: ConfirmProblem, detail: string) {
		super(detail);
		this.problem = problem;
	}
}

const random = () => randomBytes(32).toString("base64url");

const isSame = (a: string, b: string) => {
	const [one, other] = [Buffer.from(a), Buffer.from(b)];
	return one.length === other.length && timingSafeEqual(one, other);
};

export function createConfirmation({
	db,
	provider,
	client,
	redirectUri,
	key,
	clock = () => Temporal.Now.instant(),
	fetch = serverFetch,
}: ConfirmDeps) {
	/** The attempt in the cookie, if it is one of this app's. */
	function attemptIn(cookie: string | undefined): Attempt | undefined {
		if (cookie === undefined) return undefined;
		try {
			return v.parse(
				Attempt,
				JSON.parse(openSecret(key, cookie, SEALED_FOR)) as unknown,
			);
		} catch {
			return undefined;
		}
	}

	/** Redeems the code of the provider for the ID token. */
	async function idTokenFor(code: string, verifier: string): Promise<string> {
		const tokenEndpoint = await provider.tokenEndpoint();
		const { body, headers } = await authorizationCodeRequest({
			code,
			codeVerifier: verifier,
			redirectURI: redirectUri,
			options: client,
			tokenEndpoint,
		});
		const response = await fetch(tokenEndpoint, {
			method: "POST",
			body,
			headers,
		});
		if (!response.ok) {
			throw new Error(`The provider answered ${response.status} to the code`);
		}
		const { id_token: idToken } = (await response.json()) as {
			id_token?: unknown;
		};
		if (typeof idToken !== "string") {
			throw new Error("The provider's answer has no ID token");
		}
		return idToken;
	}

	/** Checks what the provider says about who signed in, and when. Throws when it does not confirm the user. */
	async function check(
		{ nonce, verifier, startedAt }: Attempt,
		code: string,
		userId: string,
	): Promise<void> {
		const account = await db.query.account.findFirst({
			where: { userId, providerId: GROUPS_PROVIDER_ID },
			columns: { accountId: true },
		});
		if (account === undefined) throw new Error("The user has no account");
		const claims = await provider.verify(
			await idTokenFor(code, verifier),
			"id_token",
		);
		if (typeof claims.nonce !== "string" || !isSame(claims.nonce, nonce)) {
			throw new Error("The ID token is of another attempt");
		}
		if (claims.sub !== account.accountId) {
			throw new ConfirmError("other-user", "Somebody else signed in");
		}
		if (typeof claims.auth_time !== "number") {
			throw new ConfirmError(
				"time-missing",
				"The provider's ID token has no auth_time, so nobody can confirm a step",
			);
		}
		const earliest = Temporal.Instant.from(startedAt).subtract(CLOCK_LEEWAY);
		if (claims.auth_time * 1000 < earliest.epochMilliseconds) {
			throw new ConfirmError(
				"not-fresh",
				"The provider did not ask the user to sign in again (prompt=login, max_age=0)",
			);
		}
	}

	return {
		/** Where to send the browser, and the cookie that belongs to the attempt. */
		async start(
			{ email, sessionId }: ConfirmingUser,
			to: string,
		): Promise<{ url: string; cookie: string }> {
			const attempt: Attempt = {
				state: random(),
				nonce: random(),
				verifier: random(),
				sessionId,
				to,
				startedAt: clock().toString(),
			};
			const url = await createAuthorizationURL({
				id: GROUPS_PROVIDER_ID,
				options: client,
				authorizationEndpoint: await provider.authorizationEndpoint(),
				redirectURI: redirectUri,
				state: attempt.state,
				codeVerifier: attempt.verifier,
				nonce: attempt.nonce,
				scopes: ["openid"],
				prompt: "login",
				loginHint: email,
				additionalParams: { max_age: "0" },
			});
			return {
				url: url.href,
				cookie: sealSecret(key, JSON.stringify(attempt), SEALED_FOR),
			};
		},

		/** Whether the provider's callback answers the attempt in the cookie, and not an ordinary sign-in. */
		isAnswerTo(params: URLSearchParams, cookie: string | undefined): boolean {
			const state = params.get("state");
			const attempt = attemptIn(cookie);
			return (
				attempt !== undefined && state !== null && isSame(state, attempt.state)
			);
		},

		/** Finishes the attempt in the cookie, for whoever is signed in now. */
		async finish(
			params: URLSearchParams,
			cookie: string | undefined,
			who: Omit<ConfirmingUser, "email"> | undefined,
		): Promise<ConfirmOutcome> {
			const attempt = attemptIn(cookie)!;
			const { to } = attempt;
			const latest = Temporal.Instant.from(attempt.startedAt).add({
				seconds: ATTEMPT_SECONDS,
			});
			try {
				if (
					who?.sessionId !== attempt.sessionId ||
					Temporal.Instant.compare(clock(), latest) > 0
				) {
					throw new ConfirmError("ended", "The attempt is over");
				}
				const code = params.get("code");
				if (code === null) {
					throw new Error(`The provider refused: ${params.get("error")}`);
				}
				await check(attempt, code, who.userId);
				await db
					.update(session)
					.set({ confirmedAt: dateFromInstant(clock()) })
					.where(
						and(eq(session.id, who.sessionId), eq(session.userId, who.userId)),
					);
				return { to };
			} catch (error) {
				return {
					to,
					problem: error instanceof ConfirmError ? error.problem : "failed",
					detail: (error as Error).message,
				};
			}
		},

		/** Until when it counts that the user signed in again in this session, while it does. */
		async confirmedUntil({
			userId,
			sessionId,
		}: Omit<ConfirmingUser, "email">): Promise<Temporal.Instant | undefined> {
			const found = await db.query.session.findFirst({
				where: { id: sessionId, userId },
				columns: { confirmedAt: true },
			});
			if (!found?.confirmedAt) return undefined;
			const until = instantFromDate(found.confirmedAt).add(CONFIRMED_FOR);
			return Temporal.Instant.compare(clock(), until) < 0 ? until : undefined;
		},
	};
}
