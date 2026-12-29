import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pkceChallenge } from "./jwt.ts";
import {
	defaultOptions,
	isAllowedRedirect,
	MockOidcError,
	type MockOidcOptions,
	parseExtraClaims,
	type RunningMockOidc,
	startMockOidc,
} from "./server.ts";

const REDIRECT = "http://localhost:5173/auth/callback";
const keyDir = mkdtempSync(join(tmpdir(), "mock-oidc-key-"));
let running: RunningMockOidc | undefined;

afterEach(async () => {
	await running?.close();
	running = undefined;
});

async function start(
	overrides: Partial<MockOidcOptions> = {},
): Promise<RunningMockOidc> {
	const options = {
		...defaultOptions({}),
		keyFile: join(keyDir, "key.pem"),
		...overrides,
	};
	running = await startMockOidc(options, { port: 0, host: "127.0.0.1" });
	// The issuer is the address the server really listens on.
	running.mock.options.issuer = running.url;
	return running;
}

const basic = (id: string, secret: string) =>
	`Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;

function decode(jwt: string): Record<string, unknown> {
	return JSON.parse(
		Buffer.from(jwt.split(".")[1]!, "base64url").toString("utf8"),
	) as Record<string, unknown>;
}

/** Runs the authorization-code flow for `user` and exchanges the code; returns the token response. */
async function signIn(
	mock: RunningMockOidc,
	user: string,
	{ scope = "openid profile email offline_access", post = false } = {},
): Promise<Record<string, string>> {
	const verifier = randomBytes(32).toString("base64url");
	const authorize = new URL(`${mock.url}/authorize`);
	authorize.search = new URLSearchParams({
		client_id: "tingbok-dev",
		redirect_uri: REDIRECT,
		response_type: "code",
		scope,
		state: "s1",
		nonce: "n1",
		code_challenge: pkceChallenge(verifier),
		code_challenge_method: "S256",
		mock_user: user,
	}).toString();
	const redirect = await fetch(authorize, { redirect: "manual" });
	expect(redirect.status).toBe(302);
	const callback = new URL(redirect.headers.get("location")!);
	expect(callback.searchParams.get("state")).toBe("s1");
	const form = new URLSearchParams({
		grant_type: "authorization_code",
		code: callback.searchParams.get("code")!,
		redirect_uri: REDIRECT,
		code_verifier: verifier,
	});
	if (post) {
		form.set("client_id", "tingbok-dev");
		form.set("client_secret", "tingbok-dev-secret");
	}
	const response = await fetch(`${mock.url}/token`, {
		method: "POST",
		body: form,
		headers: post
			? {}
			: { authorization: basic("tingbok-dev", "tingbok-dev-secret") },
	});
	expect(response.status).toBe(200);
	return (await response.json()) as Record<string, string>;
}

async function refresh(
	mock: RunningMockOidc,
	token: string,
): Promise<Response> {
	return fetch(`${mock.url}/token`, {
		method: "POST",
		body: new URLSearchParams({
			grant_type: "refresh_token",
			refresh_token: token,
		}),
		headers: { authorization: basic("tingbok-dev", "tingbok-dev-secret") },
	});
}

describe("mock OIDC provider", () => {
	it("publishes discovery and the signing key", async () => {
		const mock = await start();
		const discovery = (await (
			await fetch(`${mock.url}/.well-known/openid-configuration`)
		).json()) as Record<string, unknown>;
		expect(discovery).toMatchObject({
			issuer: mock.url,
			authorization_endpoint: `${mock.url}/authorize`,
			code_challenge_methods_supported: ["S256"],
			token_endpoint_auth_methods_supported: [
				"client_secret_basic",
				"client_secret_post",
			],
		});
		const jwks = (await (await fetch(`${mock.url}/jwks`)).json()) as {
			keys: { kid: string; alg: string; d?: string }[];
		};
		expect(jwks.keys).toHaveLength(1);
		expect(jwks.keys[0]).toMatchObject({
			alg: "RS256",
			kid: mock.mock.key.kid,
		});
		expect(jwks.keys[0]!.d).toBeUndefined();
	});

	it("says when the user signed in: just now, some time ago, or not at all", async () => {
		const mock = await start();
		const signedInAgo = (seconds: number | null) =>
			mock.mock.upsertUser("chair", {
				name: "Chair",
				email: "chair@example.org",
				signedInAgo: seconds,
			});
		const authTime = async () =>
			decode((await signIn(mock, "chair")).id_token!).auth_time;
		const now = Math.floor(Temporal.Now.instant().epochMilliseconds / 1000);
		const fresh = (await authTime()) as number;
		expect(fresh).toBeGreaterThanOrEqual(now);
		signedInAgo(3600);
		expect(await authTime()).toBeLessThanOrEqual(fresh - 3500);
		signedInAgo(null);
		expect(await authTime()).toBeUndefined();
	});

	it("signs in a seeded user with PKCE and issues JWTs with the user's claims", async () => {
		const mock = await start();
		const tokens = await signIn(mock, "chair");
		expect(tokens.refresh_token).toBeTruthy();
		expect(decode(tokens.id_token!)).toMatchObject({
			iss: mock.url,
			sub: "chair",
			aud: "tingbok-dev",
			nonce: "n1",
			email: "chair@example.org",
			groups: ["chair", "member"],
		});
		expect(decode(tokens.access_token!)).toMatchObject({
			sub: "chair",
			groups: ["chair", "member"],
		});
		const userinfo = await fetch(`${mock.url}/userinfo`, {
			headers: { authorization: `Bearer ${tokens.access_token}` },
		});
		expect(await userinfo.json()).toMatchObject({
			sub: "chair",
			name: "Charlie Chair",
			groups: ["chair", "member"],
		});
	});

	it("accepts client_secret_post and issues no refresh token without offline_access", async () => {
		const tokens = await signIn(await start(), "member", {
			scope: "openid email",
			post: true,
		});
		expect(tokens.refresh_token).toBeUndefined();
	});

	it("returns the current claims on refresh and userinfo, so group changes become visible", async () => {
		const mock = await start();
		const tokens = await signIn(mock, "member");
		await fetch(`${mock.url}/__mock/users/member`, {
			method: "PUT",
			body: JSON.stringify({
				name: "Mia Member",
				email: "member@example.org",
				groups: ["member", "board-member"],
				claims: { realm_access: { roles: ["editor"] } },
			}),
		});
		const refreshed = (await (
			await refresh(mock, tokens.refresh_token!)
		).json()) as Record<string, string>;
		expect(decode(refreshed.access_token!)).toMatchObject({
			groups: ["member", "board-member"],
			realm_access: { roles: ["editor"] },
		});
		expect(decode(refreshed.id_token!).groups).toEqual([
			"member",
			"board-member",
		]);
		expect(refreshed.refresh_token).toBe(tokens.refresh_token);
		const userinfo = await fetch(`${mock.url}/userinfo`, {
			headers: { authorization: `Bearer ${tokens.access_token}` },
		});
		expect(((await userinfo.json()) as { groups: string[] }).groups).toEqual([
			"member",
			"board-member",
		]);
	});

	it("rotates refresh tokens and rejects reuse, revoking the family", async () => {
		const mock = await start({ rotateRefreshTokens: true });
		const first = (await signIn(mock, "member")).refresh_token!;
		const second = (
			(await (await refresh(mock, first)).json()) as Record<string, string>
		).refresh_token!;
		expect(second).not.toBe(first);
		const reuse = await refresh(mock, first);
		expect(reuse.status).toBe(400);
		expect(await reuse.json()).toMatchObject({ error: "invalid_grant" });
		expect((await refresh(mock, second)).status).toBe(400);
	});

	it("makes the next refresh fail with invalid_grant after revoke", async () => {
		const mock = await start();
		const tokens = await signIn(mock, "board");
		expect(
			(await fetch(`${mock.url}/__mock/users/board/revoke`, { method: "POST" }))
				.status,
		).toBe(204);
		const response = await refresh(mock, tokens.refresh_token!);
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: "invalid_grant" });
	});

	it("rejects a wrong PKCE verifier, a reused code, a wrong client and an unknown grant", async () => {
		const mock = await start();
		const challenge = pkceChallenge(
			"right-verifier-right-verifier-right-verifier",
		);
		const params = new URLSearchParams({
			client_id: "tingbok-dev",
			redirect_uri: REDIRECT,
			response_type: "code",
			scope: "openid",
			code_challenge: challenge,
			code_challenge_method: "S256",
			mock_user: "member",
		});
		const location = (
			await fetch(`${mock.url}/authorize?${params}`, { redirect: "manual" })
		).headers.get("location")!;
		const code = new URL(location).searchParams.get("code")!;
		const exchange = (
			verifier: string,
			auth = basic("tingbok-dev", "tingbok-dev-secret"),
		) =>
			fetch(`${mock.url}/token`, {
				method: "POST",
				headers: { authorization: auth },
				body: new URLSearchParams({
					grant_type: "authorization_code",
					code,
					redirect_uri: REDIRECT,
					code_verifier: verifier,
				}),
			});
		expect((await exchange("wrong", basic("tingbok-dev", "nope"))).status).toBe(
			401,
		);
		expect(await (await exchange("wrong")).json()).toMatchObject({
			error: "invalid_grant",
		});
		expect(
			(await exchange("right-verifier-right-verifier-right-verifier")).status,
		).toBe(400);
		const unknown = await fetch(`${mock.url}/token`, {
			method: "POST",
			headers: { authorization: basic("tingbok-dev", "tingbok-dev-secret") },
			body: new URLSearchParams({ grant_type: "password" }),
		});
		expect(await unknown.json()).toEqual({ error: "unsupported_grant_type" });
		expect(
			(
				await fetch(`${mock.url}/userinfo`, {
					headers: { authorization: "Bearer nonsense" },
				})
			).status,
		).toBe(401);
	});

	it("validates authorization requests", async () => {
		const mock = await start();
		const base = {
			client_id: "tingbok-dev",
			redirect_uri: REDIRECT,
			response_type: "code",
			scope: "openid",
			state: "x",
		};
		const get = (params: Record<string, string>) =>
			fetch(`${mock.url}/authorize?${new URLSearchParams(params)}`, {
				redirect: "manual",
			});
		expect((await get({ ...base, client_id: "other" })).status).toBe(400);
		expect(
			(await get({ ...base, redirect_uri: "https://evil.example/cb" })).status,
		).toBe(400);
		const noPkce = await get(base);
		expect(noPkce.status).toBe(302);
		expect(
			new URL(noPkce.headers.get("location")!).searchParams.get("error"),
		).toBe("invalid_request");
		const withPkce = {
			...base,
			code_challenge: "abc",
			code_challenge_method: "S256",
		};
		expect(
			new URL(
				(await get({ ...withPkce, response_type: "token" })).headers.get(
					"location",
				)!,
			).searchParams.get("error"),
		).toBe("unsupported_response_type");
		expect((await get({ ...withPkce, mock_user: "nobody" })).status).toBe(400);
		const page = await get({
			...withPkce,
			login_hint: "new.person@example.org",
		});
		expect(page.status).toBe(200);
		expect(await page.text()).toContain(
			"Mock identity provider, development only",
		);
		expect(mock.mock.users.get("new-person-example-org")?.email).toBe(
			"new.person@example.org",
		);
	});

	it("signs in through the login form, seeded or with any claims", async () => {
		const mock = await start();
		const request = new URLSearchParams({
			client_id: "tingbok-dev",
			redirect_uri: REDIRECT,
			response_type: "code",
			scope: "openid",
			code_challenge: "abc",
			code_challenge_method: "S256",
		}).toString();
		const post = (fields: Record<string, string>) =>
			fetch(`${mock.url}/authorize`, {
				method: "POST",
				body: new URLSearchParams({ request, ...fields }),
				redirect: "manual",
			});
		expect((await post({ user: "admin" })).status).toBe(302);
		expect((await post({ user: "ghost" })).status).toBe(400);
		const custom = await post({
			name: "Pat",
			email: "pat@example.org",
			groups: "a, /board/members",
			claims: '{"x":{"y":1}}',
		});
		expect(custom.status).toBe(302);
		expect(mock.mock.users.get("pat-example-org")).toMatchObject({
			groups: ["a", "/board/members"],
			claims: { x: { y: 1 } },
		});
		const bad = await post({
			name: "Pat",
			email: "pat@example.org",
			claims: "{oops",
		});
		expect(bad.status).toBe(400);
		expect(await bad.text()).toContain("Extra claims must be valid JSON.");
	});

	it("auto-logs in the first seeded user when enabled", async () => {
		const mock = await start({ autoLogin: true });
		const params = new URLSearchParams({
			client_id: "tingbok-dev",
			redirect_uri: REDIRECT,
			response_type: "code",
			scope: "openid",
			code_challenge: "abc",
			code_challenge_method: "S256",
		});
		const response = await fetch(`${mock.url}/authorize?${params}`, {
			redirect: "manual",
		});
		expect(response.status).toBe(302);
		const code = new URL(response.headers.get("location")!).searchParams.get(
			"code",
		)!;
		expect(mock.mock.codes.get(code)?.userId).toBe("admin");
	});

	it("offers a control API for tests", async () => {
		const mock = await start();
		expect(await (await fetch(`${mock.url}/__mock/health`)).json()).toEqual({
			status: "ok",
			issuer: mock.url,
		});
		const put = await fetch(`${mock.url}/__mock/users/u1`, {
			method: "PUT",
			body: JSON.stringify({ name: "U", email: "u@example.org" }),
		});
		expect(await put.json()).toMatchObject({ id: "u1", name: "U" });
		expect(
			(await fetch(`${mock.url}/__mock/users/u1`, { method: "PUT", body: "{" }))
				.status,
		).toBe(400);
		expect(
			(
				await fetch(`${mock.url}/__mock/users/u1`, {
					method: "PUT",
					body: "{}",
				})
			).status,
		).toBe(400);
		const state = (await (await fetch(`${mock.url}/__mock/state`)).json()) as {
			users: { id: string }[];
		};
		expect(state.users.map((user) => user.id)).toContain("u1");
		expect(
			(await fetch(`${mock.url}/__mock/users/u1`, { method: "DELETE" })).status,
		).toBe(204);
		expect(
			(await fetch(`${mock.url}/__mock/users/u1`, { method: "DELETE" })).status,
		).toBe(404);
		expect(
			(await fetch(`${mock.url}/__mock/users/u1/revoke`, { method: "POST" }))
				.status,
		).toBe(404);
		expect(
			(await fetch(`${mock.url}/__mock/reset`, { method: "POST" })).status,
		).toBe(204);
		expect(mock.mock.users.size).toBe(6);
		expect((await fetch(`${mock.url}/__mock/nothing`)).status).toBe(404);
	});

	it("counts refresh grants and simulates an outage of /token and /userinfo", async () => {
		const mock = await start();
		const tokens = await signIn(mock, "member");
		expect((await refresh(mock, tokens.refresh_token!)).status).toBe(200);
		await refresh(mock, "unknown-token");
		const control = (body: string) =>
			fetch(`${mock.url}/__mock/outage`, { method: "PUT", body });
		expect((await control('{"status":503}')).status).toBe(204);
		const down = await refresh(mock, tokens.refresh_token!);
		expect(down.status).toBe(503);
		expect(await down.json()).toMatchObject({
			error: "temporarily_unavailable",
		});
		expect(
			(
				await fetch(`${mock.url}/userinfo`, {
					headers: { authorization: `Bearer ${tokens.access_token}` },
				})
			).status,
		).toBe(503);
		expect((await fetch(`${mock.url}/jwks`)).status).toBe(200);
		expect(
			await (await fetch(`${mock.url}/__mock/state`)).json(),
		).toMatchObject({
			refreshGrants: { member: 1 },
			outage: 503,
		});
		for (const body of ["{", '{"status":200}', '{"status":"x"}', "{}"]) {
			expect((await control(body)).status, body).toBe(400);
		}
		expect((await control('{"status":null}')).status).toBe(204);
		expect((await refresh(mock, tokens.refresh_token!)).status).toBe(200);
		expect(mock.mock.refreshGrants.get("member")).toBe(2);
		mock.mock.outage = 500;
		mock.mock.reset();
		expect(mock.mock.outage).toBeUndefined();
		expect(mock.mock.refreshGrants.size).toBe(0);
	});

	it("signs out to a local redirect", async () => {
		const mock = await start();
		const out = await fetch(
			`${mock.url}/end-session?post_logout_redirect_uri=${encodeURIComponent("http://localhost:5173/")}&state=z`,
			{
				redirect: "manual",
			},
		);
		expect(out.headers.get("location")).toBe("http://localhost:5173/?state=z");
		expect((await fetch(`${mock.url}/end-session`)).status).toBe(200);
	});

	it("refuses to run in production", async () => {
		await expect(start({ nodeEnv: "production" })).rejects.toThrow(
			MockOidcError,
		);
	});
});

describe("helpers", () => {
	it("allows only local redirect URIs", () => {
		expect(isAllowedRedirect("http://127.0.0.1:3000/cb")).toBe(true);
		expect(isAllowedRedirect("https://example.org/cb")).toBe(false);
		expect(isAllowedRedirect("javascript:alert(1)")).toBe(false);
		expect(isAllowedRedirect("http://localhost/cb#x")).toBe(false);
	});

	it("parses extra claims", () => {
		expect(parseExtraClaims(" ")).toBeUndefined();
		expect(parseExtraClaims('{"a":1}')).toEqual({ a: 1 });
		expect(() => parseExtraClaims("[1]")).toThrow("JSON object");
	});

	it("reads its settings from MOCK_OIDC_* variables", () => {
		expect(
			defaultOptions({
				MOCK_OIDC_PORT: "4999",
				MOCK_OIDC_ROTATE_REFRESH: "1",
				MOCK_OIDC_GROUPS_CLAIM: "roles",
			}),
		).toMatchObject({
			issuer: "http://localhost:4999",
			rotateRefreshTokens: true,
			groupsClaim: "roles",
		});
	});
});
