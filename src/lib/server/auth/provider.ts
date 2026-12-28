/**
 * The identity provider as the groups snapshot needs it: its discovery document, the signature
 * check of its tokens against its keys (JWKS), and its userinfo endpoint. better-auth handles
 * signing in; this module reads the claims of the tokens better-auth stored or the app refreshed.
 */
import {
	createRemoteJWKSet,
	customFetch,
	type JWTVerifyGetKey,
	jwtVerify,
} from "jose";
import type { GroupsSource } from "../config.ts";
import { serverFetch } from "../http/fetch.ts";
import { dateFromInstant } from "#lib/time/interop.ts";
import { Temporal } from "#lib/time/temporal.ts";
import type { Claims } from "./claims.ts";

/** The provider could not be reached or answered with an error: try again later. */
export class ProviderUnavailableError extends Error {
	override name = "ProviderUnavailableError";
}

/**
 * A token or userinfo response that cannot be trusted or used (not a JWT, a bad signature, the
 * wrong issuer, audience or subject). The message says what is wrong in words an admin can act on.
 */
export class TokenError extends Error {
	override name = "TokenError";
}

type Discovery = {
	issuer: string;
	jwksUri: string;
	authorizationEndpoint: string | undefined;
	tokenEndpoint: string | undefined;
	userinfoEndpoint: string | undefined;
};

export type ProviderOptions = {
	/** The issuer URL (`OIDC_ISSUER`); the discovery document lives below it. */
	issuer: string;
	clientId: string;
	/** The current time, for token expiry. */
	clock?: () => Temporal.Instant;
	fetch?: typeof serverFetch;
};

export type Provider = ReturnType<typeof createProvider>;

const NAMES: Record<Exclude<GroupsSource, "userinfo">, string> = {
	access_token: "access token",
	id_token: "ID token",
};

export function createProvider({
	issuer,
	clientId,
	clock = () => Temporal.Now.instant(),
	fetch = serverFetch,
}: ProviderOptions) {
	let discovery:
		Promise<{ meta: Discovery; keys: JWTVerifyGetKey }> | undefined;

	/** The provider's metadata and keys, fetched once; a failure is retried at the next call. */
	function metadata() {
		discovery ??= load().catch((error: unknown) => {
			discovery = undefined;
			throw error;
		});
		return discovery;
	}

	async function load() {
		const url = `${issuer}/.well-known/openid-configuration`;
		const body = (await getJson(url)) as Record<string, unknown>;
		if (typeof body.issuer !== "string" || typeof body.jwks_uri !== "string") {
			throw new ProviderUnavailableError(
				`The provider's discovery document (${url}) names no issuer or jwks_uri`,
			);
		}
		const meta: Discovery = {
			issuer: body.issuer,
			jwksUri: body.jwks_uri,
			authorizationEndpoint:
				typeof body.authorization_endpoint === "string"
					? body.authorization_endpoint
					: undefined,
			tokenEndpoint:
				typeof body.token_endpoint === "string"
					? body.token_endpoint
					: undefined,
			userinfoEndpoint:
				typeof body.userinfo_endpoint === "string"
					? body.userinfo_endpoint
					: undefined,
		};
		const keys = createRemoteJWKSet(new URL(meta.jwksUri), {
			[customFetch]: async (input, init) => {
				const response = await reach(input, init);
				if (!response.ok) {
					throw new ProviderUnavailableError(
						`The provider's keys (${meta.jwksUri}) answered ${response.status}`,
					);
				}
				return response;
			},
		});
		return { meta, keys };
	}

	/** A request to the provider; network failures and timeouts become `ProviderUnavailableError`. */
	async function reach(
		url: string,
		init: Parameters<typeof serverFetch>[1] = {},
	): Promise<Response> {
		try {
			return await fetch(url, init);
		} catch (error) {
			throw new ProviderUnavailableError(
				`The provider could not be reached (${url}): ${(error as Error).message}`,
				{ cause: error },
			);
		}
	}

	async function getJson(url: string, headers: HeadersInit = {}) {
		const response = await reach(url, {
			headers: { accept: "application/json", ...headers },
		});
		if (!response.ok) {
			throw new ProviderUnavailableError(
				`The provider answered ${response.status} (${url})`,
			);
		}
		try {
			return (await response.json()) as unknown;
		} catch {
			throw new ProviderUnavailableError(
				`The provider's answer is not JSON (${url})`,
			);
		}
	}

	/**
	 * The claims of a token, after checking that it is a JWT signed with the provider's keys, issued
	 * by it, not expired, about `subject` when one is given, and (an ID token) meant for this client.
	 */
	async function verify(
		token: string,
		kind: Exclude<GroupsSource, "userinfo">,
		subject?: string,
	): Promise<Claims> {
		const name = NAMES[kind];
		if (token.split(".").length !== 3) {
			throw new TokenError(
				`The provider's ${name} is not a JWT, so the groups cannot be read from it: set OIDC_GROUPS_SOURCE to ${kind === "access_token" ? "id_token or userinfo" : "access_token or userinfo"}`,
			);
		}
		const { meta, keys } = await metadata();
		let claims: Claims;
		try {
			({ payload: claims } = await jwtVerify(token, keys, {
				issuer: meta.issuer,
				...(kind === "id_token" ? { audience: clientId } : {}),
				currentDate: dateFromInstant(clock()),
			}));
		} catch (error) {
			if (error instanceof ProviderUnavailableError) throw error;
			throw new TokenError(
				`The provider's ${name} failed verification: ${(error as Error).message}`,
				{ cause: error },
			);
		}
		if (subject !== undefined && claims.sub !== subject) {
			throw new TokenError(
				`The provider's ${name} is about another subject than the account`,
			);
		}
		return claims;
	}

	/** The userinfo response for `accessToken`, which must be about `subject`. */
	async function userinfo(accessToken: string, subject: string) {
		const { meta } = await metadata();
		if (!meta.userinfoEndpoint) {
			throw new TokenError(
				"The provider has no userinfo endpoint: set OIDC_GROUPS_SOURCE to access_token or id_token",
			);
		}
		const claims = await getJson(meta.userinfoEndpoint, {
			authorization: `Bearer ${accessToken}`,
		});
		if (
			typeof claims !== "object" ||
			claims === null ||
			(claims as Claims).sub !== subject
		) {
			throw new TokenError(
				"The provider's userinfo response is about another subject than the account",
			);
		}
		return claims as Claims;
	}

	/** The provider's token endpoint, where refresh tokens are redeemed. */
	async function tokenEndpoint(): Promise<string> {
		const { meta } = await metadata();
		if (!meta.tokenEndpoint) {
			throw new ProviderUnavailableError(
				"The provider's discovery document names no token_endpoint",
			);
		}
		return meta.tokenEndpoint;
	}

	/** The provider's page for signing in. */
	async function authorizationEndpoint(): Promise<string> {
		const { meta } = await metadata();
		if (!meta.authorizationEndpoint) {
			throw new ProviderUnavailableError(
				"The provider's discovery document names no authorization_endpoint",
			);
		}
		return meta.authorizationEndpoint;
	}

	return { verify, userinfo, tokenEndpoint, authorizationEndpoint };
}

/**
 * The claims of the tokens from `source`: the verified access or ID token, or the userinfo
 * response for the access token.
 */
export function claimsFrom(
	provider: Provider,
	source: GroupsSource,
	tokens: { accessToken: string; idToken: string | undefined },
	subject: string,
): Promise<Claims> {
	switch (source) {
		case "access_token":
			return provider.verify(tokens.accessToken, "access_token", subject);
		case "id_token":
			if (!tokens.idToken) {
				return Promise.reject(
					new TokenError(
						"The provider sent no ID token: set OIDC_GROUPS_SOURCE to access_token or userinfo",
					),
				);
			}
			return provider.verify(tokens.idToken, "id_token", subject);
		case "userinfo":
			return provider.userinfo(tokens.accessToken, subject);
	}
}
