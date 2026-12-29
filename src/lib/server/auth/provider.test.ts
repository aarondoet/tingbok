import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { serverFetch } from "../http/fetch.ts";
import {
	claimsFrom,
	createProvider,
	ProviderUnavailableError,
	TokenError,
} from "./provider.ts";

const clock = new FakeClock("2026-12-03T10:00:00Z");
let mock: RunningMockOidc;
let other: RunningMockOidc;

async function start(): Promise<RunningMockOidc> {
	const running = await startMockOidc(
		{
			...defaultOptions({}),
			keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
			now: () => Math.floor(clock.now().epochMilliseconds / 1000),
		},
		{ port: 0, host: "127.0.0.1" },
	);
	running.mock.options.issuer = running.url;
	return running;
}

beforeAll(async () => {
	mock = await start();
	other = await start();
	mock.mock.upsertUser("ida", {
		name: "Ida",
		email: "ida@example.org",
		groups: ["member"],
	});
	other.mock.upsertUser("ida", {
		name: "Ida",
		email: "ida@example.org",
		groups: ["admin"],
	});
});

afterAll(async () => {
	await mock?.close();
	await other?.close();
});

const provider = () =>
	createProvider({
		issuer: mock.url,
		clientId: "tingbok-dev",
		clock: clock.now,
	});

/** Tokens the mock issues for `ida` right now. */
function tokensOf(running = mock) {
	const response = running.mock.tokens(
		running.mock.users.get("ida")!,
		"openid offline_access",
	);
	return {
		accessToken: response.access_token as string,
		idToken: response.id_token as string,
	};
}

/** A fetch that answers every request with `respond(url)`. */
function answering(respond: (url: string) => Response) {
	return (url: string | URL) => Promise.resolve(respond(String(url)));
}

describe("verifying tokens", () => {
	it("returns the claims of a signed access token and ID token", async () => {
		const tokens = tokensOf();
		expect(
			await provider().verify(tokens.accessToken, "access_token", "ida"),
		).toMatchObject({ sub: "ida", groups: ["member"] });
		expect(
			await provider().verify(tokens.idToken, "id_token", "ida"),
		).toMatchObject({ sub: "ida", aud: "tingbok-dev" });
	});

	it("checks expiry against the current time by default", async () => {
		const options = mock.mock.options;
		const fixed = options.now;
		options.now = () =>
			Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
		try {
			const live = createProvider({
				issuer: mock.url,
				clientId: "tingbok-dev",
			});
			expect(
				await live.verify(tokensOf().accessToken, "access_token", "ida"),
			).toMatchObject({ sub: "ida" });
		} finally {
			options.now = fixed;
		}
	});

	it("rejects an opaque token with a message that says what to configure", async () => {
		await expect(
			provider().verify("opaque-token", "access_token", "ida"),
		).rejects.toThrow(
			new TokenError(
				"The provider's access token is not a JWT, so the groups cannot be read from it: set OIDC_GROUPS_SOURCE to id_token or userinfo",
			),
		);
		await expect(
			provider().verify("opaque", "id_token", "ida"),
		).rejects.toThrow(/set OIDC_GROUPS_SOURCE to access_token or userinfo/);
	});

	it("rejects a token signed by another key, a changed token and an expired one", async () => {
		await expect(
			provider().verify(tokensOf(other).accessToken, "access_token", "ida"),
		).rejects.toBeInstanceOf(TokenError);
		const [header, payload, signature] = tokensOf().accessToken.split(".");
		const changed = Buffer.from(
			JSON.stringify({
				...JSON.parse(Buffer.from(payload!, "base64url").toString()),
				groups: ["admin"],
			}),
		).toString("base64url");
		await expect(
			provider().verify(
				`${header}.${changed}.${signature}`,
				"access_token",
				"ida",
			),
		).rejects.toThrow(/access token failed verification/);
		const expired = tokensOf().accessToken;
		const later = createProvider({
			issuer: mock.url,
			clientId: "tingbok-dev",
			clock: () => clock.now().add({ hours: 1 }),
		});
		await expect(later.verify(expired, "access_token", "ida")).rejects.toThrow(
			/"exp" claim timestamp check failed/,
		);
	});

	it("rejects an ID token for another client and a token about another subject", async () => {
		const elsewhere = createProvider({
			issuer: mock.url,
			clientId: "another-client",
			clock: clock.now,
		});
		await expect(
			elsewhere.verify(tokensOf().idToken, "id_token", "ida"),
		).rejects.toThrow(/ID token failed verification.*aud/);
		await expect(
			provider().verify(tokensOf().accessToken, "access_token", "otto"),
		).rejects.toThrow(
			new TokenError(
				"The provider's access token is about another subject than the account",
			),
		);
	});
});

describe("userinfo", () => {
	it("returns the current claims for the access token", async () => {
		expect(
			await provider().userinfo(tokensOf().accessToken, "ida"),
		).toMatchObject({ sub: "ida", groups: ["member"] });
	});

	it("rejects an answer about another subject", async () => {
		await expect(
			provider().userinfo(tokensOf().accessToken, "otto"),
		).rejects.toThrow(/userinfo response is about another subject/);
		const odd = createProvider({
			issuer: mock.url,
			clientId: "tingbok-dev",
			fetch: answering((url) =>
				url.endsWith("openid-configuration")
					? Response.json({
							issuer: mock.url,
							jwks_uri: `${mock.url}/jwks`,
							userinfo_endpoint: `${mock.url}/userinfo`,
						})
					: Response.json(null),
			),
		});
		await expect(odd.userinfo("token", "ida")).rejects.toBeInstanceOf(
			TokenError,
		);
	});

	it("needs a userinfo endpoint", async () => {
		const without = createProvider({
			issuer: mock.url,
			clientId: "tingbok-dev",
			fetch: answering(() =>
				Response.json({ issuer: mock.url, jwks_uri: `${mock.url}/jwks` }),
			),
		});
		await expect(without.userinfo("token", "ida")).rejects.toThrow(
			"The provider has no userinfo endpoint: set OIDC_GROUPS_SOURCE to access_token or id_token",
		);
	});

	it("reports a provider that refuses the token as unavailable", async () => {
		await expect(provider().userinfo("not-a-token", "ida")).rejects.toThrow(
			new ProviderUnavailableError(
				`The provider answered 401 (${mock.url}/userinfo)`,
			),
		);
	});
});

describe("an unavailable provider", () => {
	it("is reported as unavailable, and found again at the next call", async () => {
		let up = false;
		const flaky = createProvider({
			issuer: mock.url,
			clientId: "tingbok-dev",
			clock: clock.now,
			fetch: (url, init) =>
				up
					? serverFetch(url, init)
					: Promise.reject(new TypeError("fetch failed")),
		});
		const token = tokensOf().accessToken;
		await expect(flaky.verify(token, "access_token", "ida")).rejects.toThrow(
			new ProviderUnavailableError(
				`The provider could not be reached (${mock.url}/.well-known/openid-configuration): fetch failed`,
			),
		);
		up = true;
		expect(await flaky.verify(token, "access_token", "ida")).toMatchObject({
			sub: "ida",
		});
	});

	it("is unavailable when discovery fails, is not JSON or names no keys", async () => {
		for (const [response, message] of [
			[new Response("down", { status: 503 }), "answered 503"],
			[new Response("<html>"), "is not JSON"],
			[Response.json({ issuer: mock.url }), "names no issuer or jwks_uri"],
			[Response.json({ jwks_uri: "x" }), "names no issuer or jwks_uri"],
		] as const) {
			const broken = createProvider({
				issuer: mock.url,
				clientId: "tingbok-dev",
				fetch: answering(() => response.clone()),
			});
			const error = await broken
				.verify(tokensOf().accessToken, "access_token", "ida")
				.catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(ProviderUnavailableError);
			expect((error as Error).message).toContain(message);
		}
	});

	it("is unavailable when its keys cannot be fetched", async () => {
		const keyless = createProvider({
			issuer: mock.url,
			clientId: "tingbok-dev",
			clock: clock.now,
			fetch: answering((url) =>
				url.endsWith("openid-configuration")
					? Response.json({ issuer: mock.url, jwks_uri: `${mock.url}/keys` })
					: new Response("no", { status: 500 }),
			),
		});
		await expect(
			keyless.verify(tokensOf().accessToken, "access_token", "ida"),
		).rejects.toThrow(
			new ProviderUnavailableError(
				`The provider's keys (${mock.url}/keys) answered 500`,
			),
		);
	});
});

describe("tokenEndpoint", () => {
	it("is the one from the discovery document", async () => {
		expect(await provider().tokenEndpoint()).toBe(`${mock.url}/token`);
	});

	it("is unavailable when the discovery document names none", async () => {
		const without = createProvider({
			issuer: mock.url,
			clientId: "tingbok-dev",
			fetch: answering(() =>
				Response.json({ issuer: mock.url, jwks_uri: `${mock.url}/jwks` }),
			),
		});
		await expect(without.tokenEndpoint()).rejects.toThrow(
			new ProviderUnavailableError(
				"The provider's discovery document names no token_endpoint",
			),
		);
	});
});

describe("authorizationEndpoint", () => {
	it("is the one from the discovery document", async () => {
		expect(await provider().authorizationEndpoint()).toBe(
			`${mock.url}/authorize`,
		);
	});

	it("is unavailable when the discovery document names none", async () => {
		const without = createProvider({
			issuer: mock.url,
			clientId: "tingbok-dev",
			fetch: answering(() =>
				Response.json({ issuer: mock.url, jwks_uri: `${mock.url}/jwks` }),
			),
		});
		await expect(without.authorizationEndpoint()).rejects.toThrow(
			new ProviderUnavailableError(
				"The provider's discovery document names no authorization_endpoint",
			),
		);
	});
});

describe("claimsFrom", () => {
	it("reads the claims from the configured source", async () => {
		const tokens = tokensOf();
		for (const source of ["access_token", "id_token", "userinfo"] as const) {
			expect(
				await claimsFrom(provider(), source, tokens, "ida"),
				source,
			).toMatchObject({ sub: "ida", groups: ["member"] });
		}
	});

	it("needs an ID token for the id_token source", async () => {
		await expect(
			claimsFrom(
				provider(),
				"id_token",
				{ accessToken: tokensOf().accessToken, idToken: undefined },
				"ida",
			),
		).rejects.toThrow(
			"The provider sent no ID token: set OIDC_GROUPS_SOURCE to access_token or userinfo",
		);
	});
});
