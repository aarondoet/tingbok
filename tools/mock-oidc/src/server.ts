/**
 * A mock OpenID Connect provider for development and tests. It implements the minimum a generic
 * OIDC client needs (discovery, JWKS, authorization code with PKCE S256, refresh tokens, userinfo,
 * end session), a login page offering seeded users or any user with any claims, and a control API
 * under `/__mock/` for tests. It is never part of the production app or image.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import {
	createServer,
	type IncomingMessage,
	type Server,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import {
	loadOrCreateKey,
	pkceChallenge,
	type SigningKey,
	signJwt,
	verifyJwt,
} from "./jwt.ts";
import { loginPage, messagePage } from "./page.ts";

export type MockUser = {
	id: string;
	name: string;
	email: string;
	email_verified?: boolean;
	preferred_username?: string;
	/** The groups claim; undefined leaves the claim out (to test a missing claim). */
	groups?: string[];
	/** Any further claims, nested objects allowed (e.g. `realm_access: { roles: [...] }`). */
	claims?: Record<string, unknown>;
	/**
	 * What the ID token says about when the user signed in (`auth_time`): seconds since then, or `null` for a
	 * provider that does not say. By default the user signed in just now.
	 */
	signedInAgo?: number | null;
};

export type MockOidcOptions = {
	/** The issuer URL as clients and browsers reach it, e.g. `http://localhost:4010`. */
	issuer: string;
	clientId: string;
	clientSecret: string;
	/** Name of the groups claim. */
	groupsClaim: string;
	/** Rotate refresh tokens and reject a reused one (revoking its whole family), like Keycloak. */
	rotateRefreshTokens: boolean;
	/** Skip the login page: sign in the `login_hint` user, or the first seeded user. */
	autoLogin: boolean;
	/** Where the signing key is kept (generated on first start). */
	keyFile: string;
	/** The seeded users (reloaded on every start and on reset). */
	usersFile: string;
	/** `NODE_ENV`: the mock refuses to run in production. */
	nodeEnv?: string | undefined;
	/** Current time in seconds; injectable for tests. */
	now?: () => number;
	/** Lifetime of access and ID tokens in seconds. */
	tokenTtl?: number;
};

type Code = {
	userId: string;
	redirectUri: string;
	codeChallenge: string;
	nonce: string | undefined;
	scope: string;
	expiresAt: number;
};

type RefreshToken = {
	userId: string;
	scope: string;
	family: string;
	/** False once rotated out or revoked. */
	active: boolean;
};

export class MockOidcError extends Error {}

export function defaultOptions(
	env: Record<string, string | undefined>,
): MockOidcOptions {
	const port = env.MOCK_OIDC_PORT ?? "4010";
	return {
		issuer: (env.MOCK_OIDC_ISSUER ?? `http://localhost:${port}`).replace(
			/\/$/,
			"",
		),
		clientId: env.MOCK_OIDC_CLIENT_ID ?? "tingbok-dev",
		clientSecret: env.MOCK_OIDC_CLIENT_SECRET ?? "tingbok-dev-secret",
		groupsClaim: env.MOCK_OIDC_GROUPS_CLAIM ?? "groups",
		rotateRefreshTokens: env.MOCK_OIDC_ROTATE_REFRESH === "1",
		autoLogin: env.MOCK_OIDC_AUTO_LOGIN === "1",
		keyFile: env.MOCK_OIDC_KEY_FILE ?? ".dev/mock-oidc/signing-key.pem",
		usersFile:
			env.MOCK_OIDC_USERS_FILE ??
			new URL("../users.json", import.meta.url).pathname,
		nodeEnv: env.NODE_ENV,
	};
}

/** Redirect URIs must point at this machine: the mock only serves local development and tests. */
export function isAllowedRedirect(uri: string): boolean {
	const url = URL.parse(uri);
	return (
		!!url &&
		/^https?:$/.test(url.protocol) &&
		["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
		!url.hash
	);
}

const token = () => randomBytes(24).toString("base64url");

export class MockOidc {
	readonly options: Required<Omit<MockOidcOptions, "nodeEnv">> & {
		nodeEnv?: string | undefined;
	};
	readonly key: SigningKey;
	users = new Map<string, MockUser>();
	codes = new Map<string, Code>();
	refreshTokens = new Map<string, RefreshToken>();
	/** Refresh-token grants received (successful or not), per user id. */
	refreshGrants = new Map<string, number>();
	/**
	 * A simulated outage: while set, `/token` and `/userinfo` answer with this status (for example
	 * 503), as a provider that is down or failing would.
	 */
	outage: number | undefined;

	constructor(options: MockOidcOptions) {
		if (options.nodeEnv === "production") {
			throw new MockOidcError(
				"The mock OIDC provider refuses to run with NODE_ENV=production.",
			);
		}
		this.options = {
			now: () => Math.floor(Temporal.Now.instant().epochMilliseconds / 1000),
			tokenTtl: 300,
			...options,
		};
		this.key = loadOrCreateKey(this.options.keyFile);
		this.reset();
	}

	/** Reloads the seeded users and forgets every code and token. */
	reset(): void {
		const seeded = JSON.parse(
			readFileSync(this.options.usersFile, "utf8"),
		) as MockUser[];
		this.users = new Map(seeded.map((user) => [user.id, user]));
		this.codes.clear();
		this.refreshTokens.clear();
		this.refreshGrants.clear();
		this.outage = undefined;
	}

	upsertUser(id: string, data: Omit<MockUser, "id">): MockUser {
		const user = { ...data, id };
		this.users.set(id, user);
		return user;
	}

	deleteUser(id: string): boolean {
		this.revoke(id);
		return this.users.delete(id);
	}

	/** Revokes every refresh token of a user: their next refresh fails with `invalid_grant`. */
	revoke(userId: string): void {
		for (const refresh of this.refreshTokens.values()) {
			if (refresh.userId === userId) refresh.active = false;
		}
	}

	/** The user's current claims (what the ID token, access token and userinfo carry). */
	claims(user: MockUser): Record<string, unknown> {
		return {
			sub: user.id,
			name: user.name,
			email: user.email,
			email_verified: user.email_verified ?? true,
			preferred_username: user.preferred_username ?? user.id,
			...(user.groups === undefined
				? {}
				: { [this.options.groupsClaim]: user.groups }),
			...user.claims,
		};
	}

	discovery(): Record<string, unknown> {
		const { issuer } = this.options;
		return {
			issuer,
			authorization_endpoint: `${issuer}/authorize`,
			token_endpoint: `${issuer}/token`,
			userinfo_endpoint: `${issuer}/userinfo`,
			jwks_uri: `${issuer}/jwks`,
			end_session_endpoint: `${issuer}/end-session`,
			response_types_supported: ["code"],
			grant_types_supported: ["authorization_code", "refresh_token"],
			subject_types_supported: ["public"],
			id_token_signing_alg_values_supported: ["RS256"],
			scopes_supported: ["openid", "profile", "email", "offline_access"],
			token_endpoint_auth_methods_supported: [
				"client_secret_basic",
				"client_secret_post",
			],
			code_challenge_methods_supported: ["S256"],
			claims_supported: [
				"sub",
				"name",
				"email",
				"email_verified",
				"preferred_username",
				this.options.groupsClaim,
			],
		};
	}

	/** Issues an authorization code for a signed-in user and returns the redirect URL. */
	issueCode(userId: string, params: URLSearchParams): string {
		const code = token();
		this.codes.set(code, {
			userId,
			redirectUri: params.get("redirect_uri")!,
			codeChallenge: params.get("code_challenge")!,
			nonce: params.get("nonce") ?? undefined,
			scope: params.get("scope") ?? "openid",
			expiresAt: this.options.now() + 60,
		});
		const redirect = new URL(params.get("redirect_uri")!);
		redirect.searchParams.set("code", code);
		const state = params.get("state");
		if (state !== null) redirect.searchParams.set("state", state);
		redirect.searchParams.set("iss", this.options.issuer);
		return redirect.toString();
	}

	tokens(
		user: MockUser,
		scope: string,
		nonce?: string,
		family?: string,
	): Record<string, unknown> {
		const now = this.options.now();
		const { issuer, clientId, tokenTtl } = this.options;
		const claims = this.claims(user);
		const common = { iss: issuer, sub: user.id, iat: now, exp: now + tokenTtl };
		const response: Record<string, unknown> = {
			token_type: "Bearer",
			expires_in: tokenTtl,
			scope,
			access_token: signJwt(this.key, {
				...claims,
				...common,
				aud: clientId,
				azp: clientId,
				scope,
				typ: "Bearer",
			}),
			id_token: signJwt(this.key, {
				...claims,
				...common,
				aud: clientId,
				azp: clientId,
				...(user.signedInAgo === null
					? {}
					: { auth_time: now - (user.signedInAgo ?? 0) }),
				...(nonce === undefined ? {} : { nonce }),
			}),
		};
		if (scope.split(" ").includes("offline_access")) {
			const refresh = token();
			this.refreshTokens.set(refresh, {
				userId: user.id,
				scope,
				family: family ?? token(),
				active: true,
			});
			response.refresh_token = refresh;
		}
		return response;
	}

	/** The `/token` endpoint: returns [status, body]. */
	exchange(
		form: URLSearchParams,
		authorization: string | undefined,
	): [number, Record<string, unknown>] {
		const client = clientCredentials(form, authorization);
		if (!client || !this.validClient(client.id, client.secret)) {
			return [401, { error: "invalid_client" }];
		}
		const grant = form.get("grant_type");
		if (grant === "authorization_code") {
			const code = this.codes.get(form.get("code") ?? "");
			this.codes.delete(form.get("code") ?? "");
			if (
				!code ||
				code.expiresAt <= this.options.now() ||
				code.redirectUri !== form.get("redirect_uri")
			) {
				return [
					400,
					{
						error: "invalid_grant",
						error_description: "unknown, used or expired code",
					},
				];
			}
			if (
				pkceChallenge(form.get("code_verifier") ?? "") !== code.codeChallenge
			) {
				return [
					400,
					{
						error: "invalid_grant",
						error_description: "PKCE verification failed",
					},
				];
			}
			const user = this.users.get(code.userId);
			if (!user)
				return [
					400,
					{ error: "invalid_grant", error_description: "unknown user" },
				];
			return [200, this.tokens(user, code.scope, code.nonce)];
		}
		if (grant === "refresh_token") {
			const refresh = this.refreshTokens.get(form.get("refresh_token") ?? "");
			if (refresh) {
				this.refreshGrants.set(
					refresh.userId,
					(this.refreshGrants.get(refresh.userId) ?? 0) + 1,
				);
			}
			const user = refresh && this.users.get(refresh.userId);
			if (!refresh || !refresh.active || !user) {
				if (refresh && this.options.rotateRefreshTokens)
					this.revokeFamily(refresh.family);
				return [
					400,
					{
						error: "invalid_grant",
						error_description: "refresh token is not active",
					},
				];
			}
			if (this.options.rotateRefreshTokens) refresh.active = false;
			const response = this.tokens(
				user,
				refresh.scope,
				undefined,
				refresh.family,
			);
			if (!this.options.rotateRefreshTokens) {
				// Without rotation the client keeps its refresh token.
				this.refreshTokens.delete(response.refresh_token as string);
				response.refresh_token = form.get("refresh_token");
			}
			return [200, response];
		}
		return [400, { error: "unsupported_grant_type" }];
	}

	private revokeFamily(family: string): void {
		for (const refresh of this.refreshTokens.values()) {
			if (refresh.family === family) refresh.active = false;
		}
	}

	private validClient(id: string, secret: string): boolean {
		const expected = Buffer.from(
			`${this.options.clientId}:${this.options.clientSecret}`,
		);
		const given = Buffer.from(`${id}:${secret}`);
		return expected.length === given.length && timingSafeEqual(expected, given);
	}

	/** The `/userinfo` endpoint: the current claims of the access token's user. */
	userinfo(
		authorization: string | undefined,
	): [number, Record<string, unknown>] {
		const bearer = /^Bearer (.+)$/i.exec(authorization ?? "")?.[1];
		const payload = bearer
			? verifyJwt(this.key, bearer, this.options.now())
			: undefined;
		const user = payload && this.users.get(payload.sub as string);
		if (!user) return [401, { error: "invalid_token" }];
		return [200, this.claims(user)];
	}

	/** Checks an authorization request; returns an error to show (not redirect) or undefined. */
	checkAuthorize(params: URLSearchParams): string | undefined {
		if (params.get("client_id") !== this.options.clientId)
			return "Unknown client_id.";
		const redirect = params.get("redirect_uri") ?? "";
		if (!isAllowedRedirect(redirect)) {
			return "The redirect_uri must be an http(s) URL on localhost, 127.0.0.1 or [::1].";
		}
		return undefined;
	}

	/** Errors that are sent back to the client as a redirect (RFC 6749 4.1.2.1). */
	authorizeRedirectError(params: URLSearchParams): string | undefined {
		let error: string | undefined;
		if (params.get("response_type") !== "code")
			error = "unsupported_response_type";
		else if (!(params.get("scope") ?? "").split(" ").includes("openid"))
			error = "invalid_scope";
		else if (
			!params.get("code_challenge") ||
			params.get("code_challenge_method") !== "S256"
		) {
			error = "invalid_request";
		}
		if (!error) return undefined;
		const redirect = new URL(params.get("redirect_uri")!);
		redirect.searchParams.set("error", error);
		const state = params.get("state");
		if (state !== null) redirect.searchParams.set("state", state);
		return redirect.toString();
	}

	/** Finds a user by email, or creates one from the address (for `login_hint`). */
	userForEmail(email: string): MockUser {
		for (const user of this.users.values()) {
			if (user.email.toLowerCase() === email.toLowerCase()) return user;
		}
		const id = email.toLowerCase().replace(/[^a-z0-9]+/g, "-");
		return this.upsertUser(id, {
			name: email.split("@")[0]!,
			email,
			groups: [],
		});
	}
}

function clientCredentials(
	form: URLSearchParams,
	authorization: string | undefined,
): { id: string; secret: string } | undefined {
	const basic = /^Basic (.+)$/i.exec(authorization ?? "")?.[1];
	if (basic) {
		const decoded = Buffer.from(basic, "base64").toString("utf8");
		const colon = decoded.indexOf(":");
		if (colon === -1) return undefined;
		return {
			id: decodeURIComponent(decoded.slice(0, colon)),
			secret: decodeURIComponent(decoded.slice(colon + 1)),
		};
	}
	const id = form.get("client_id");
	const secret = form.get("client_secret");
	return id !== null && secret !== null ? { id, secret } : undefined;
}

async function readBody(req: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString("utf8");
}

function send(
	res: ServerResponse,
	status: number,
	body: unknown,
	headers: Record<string, string> = {},
): void {
	const text = typeof body === "string" ? body : JSON.stringify(body);
	res.writeHead(status, {
		"content-type":
			typeof body === "string"
				? "text/html; charset=utf-8"
				: "application/json",
		"cache-control": "no-store",
		...headers,
	});
	res.end(text);
}

function redirect(res: ServerResponse, location: string): void {
	res.writeHead(302, { location, "cache-control": "no-store" });
	res.end();
}

/** Parses the login form's extra-claims field; throws a readable error for invalid JSON. */
export function parseExtraClaims(
	text: string,
): Record<string, unknown> | undefined {
	if (!text.trim()) return undefined;
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		throw new MockOidcError("Extra claims must be valid JSON.");
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		throw new MockOidcError("Extra claims must be a JSON object.");
	}
	return value as Record<string, unknown>;
}

/** Handles one HTTP request. */
export async function handle(
	mock: MockOidc,
	req: IncomingMessage,
	res: ServerResponse,
): Promise<void> {
	const url = new URL(req.url ?? "/", mock.options.issuer);
	const path = url.pathname;
	const method = req.method ?? "GET";

	if (path === "/.well-known/openid-configuration")
		return send(res, 200, mock.discovery());
	if (path === "/jwks") return send(res, 200, { keys: [mock.key.publicJwk] });

	if (path === "/authorize" && method === "GET") {
		const params = url.searchParams;
		const problem = mock.checkAuthorize(params);
		if (problem)
			return send(res, 400, messagePage("Invalid sign-in request", problem));
		const error = mock.authorizeRedirectError(params);
		if (error) return redirect(res, error);
		const mockUser = params.get("mock_user");
		if (mockUser !== null) {
			if (!mock.users.has(mockUser)) {
				return send(
					res,
					400,
					messagePage("Unknown user", `There is no mock user "${mockUser}".`),
				);
			}
			return redirect(res, mock.issueCode(mockUser, params));
		}
		const hint = params.get("login_hint");
		const hinted = hint ? mock.userForEmail(hint) : undefined;
		if (mock.options.autoLogin) {
			const user = hinted ?? mock.users.values().next().value;
			if (user) return redirect(res, mock.issueCode(user.id, params));
		}
		return send(
			res,
			200,
			loginPage([...mock.users.values()], params, hinted?.id),
		);
	}

	if (path === "/authorize" && method === "POST") {
		const form = new URLSearchParams(await readBody(req));
		const params = new URLSearchParams(form.get("request") ?? "");
		const problem = mock.checkAuthorize(params);
		if (problem)
			return send(res, 400, messagePage("Invalid sign-in request", problem));
		const chosen = form.get("user");
		if (chosen) {
			if (!mock.users.has(chosen)) {
				return send(
					res,
					400,
					messagePage("Unknown user", `There is no mock user "${chosen}".`),
				);
			}
			return redirect(res, mock.issueCode(chosen, params));
		}
		const email = (form.get("email") ?? "").trim();
		const name = (form.get("name") ?? "").trim();
		let claims: Record<string, unknown> | undefined;
		try {
			if (!email || !name)
				throw new MockOidcError("Name and email are required.");
			claims = parseExtraClaims(form.get("claims") ?? "");
		} catch (error) {
			return send(
				res,
				400,
				loginPage(
					[...mock.users.values()],
					params,
					undefined,
					(error as Error).message,
				),
			);
		}
		const groups = (form.get("groups") ?? "")
			.split(",")
			.map((group) => group.trim())
			.filter(Boolean);
		const id = email.toLowerCase().replace(/[^a-z0-9]+/g, "-");
		mock.upsertUser(id, { name, email, groups, ...(claims ? { claims } : {}) });
		return redirect(res, mock.issueCode(id, params));
	}

	if (
		mock.outage !== undefined &&
		(path === "/token" || path === "/userinfo")
	) {
		return send(res, mock.outage, {
			error: "temporarily_unavailable",
			error_description: "simulated outage",
		});
	}

	if (path === "/token" && method === "POST") {
		const [status, body] = mock.exchange(
			new URLSearchParams(await readBody(req)),
			req.headers.authorization,
		);
		return send(
			res,
			status,
			body,
			status === 401 ? { "www-authenticate": 'Basic realm="mock-oidc"' } : {},
		);
	}

	if (path === "/userinfo") {
		const [status, body] = mock.userinfo(req.headers.authorization);
		return send(
			res,
			status,
			body,
			status === 401
				? { "www-authenticate": 'Bearer error="invalid_token"' }
				: {},
		);
	}

	if (path === "/end-session") {
		const target = url.searchParams.get("post_logout_redirect_uri");
		if (target && isAllowedRedirect(target)) {
			const back = new URL(target);
			const state = url.searchParams.get("state");
			if (state !== null) back.searchParams.set("state", state);
			return redirect(res, back.toString());
		}
		return send(
			res,
			200,
			messagePage(
				"Signed out",
				"You are signed out of the mock identity provider.",
			),
		);
	}

	if (path.startsWith("/__mock/"))
		return control(mock, method, path.slice("/__mock".length), req, res);

	return send(res, 404, { error: "not_found" });
}

async function control(
	mock: MockOidc,
	method: string,
	path: string,
	req: IncomingMessage,
	res: ServerResponse,
): Promise<void> {
	if (path === "/health" && method === "GET")
		return send(res, 200, { status: "ok", issuer: mock.options.issuer });
	if (path === "/state" && method === "GET") {
		return send(res, 200, {
			issuer: mock.options.issuer,
			clientId: mock.options.clientId,
			groupsClaim: mock.options.groupsClaim,
			rotateRefreshTokens: mock.options.rotateRefreshTokens,
			users: [...mock.users.values()],
			activeRefreshTokens: [...mock.refreshTokens.values()].filter(
				(refresh) => refresh.active,
			).length,
			refreshGrants: Object.fromEntries(mock.refreshGrants),
			outage: mock.outage ?? null,
		});
	}
	if (path === "/outage" && method === "PUT") {
		let body: { status?: unknown };
		try {
			body = JSON.parse(await readBody(req)) as { status?: unknown };
		} catch {
			return send(res, 400, { error: "the body must be JSON" });
		}
		const status = body?.status;
		if (
			status !== null &&
			!(
				Number.isInteger(status) &&
				(status as number) >= 400 &&
				(status as number) <= 599
			)
		) {
			return send(res, 400, {
				error: "status must be an HTTP error status (400-599) or null",
			});
		}
		mock.outage = (status as number | null) ?? undefined;
		res.writeHead(204).end();
		return;
	}
	if (path === "/reset" && method === "POST") {
		mock.reset();
		res.writeHead(204).end();
		return;
	}
	const match = /^\/users\/([^/]+)(\/revoke)?$/.exec(path);
	if (match) {
		const id = decodeURIComponent(match[1]!);
		if (match[2] && method === "POST") {
			if (!mock.users.has(id)) return send(res, 404, { error: "unknown user" });
			mock.revoke(id);
			res.writeHead(204).end();
			return;
		}
		if (!match[2] && method === "PUT") {
			let data: Omit<MockUser, "id">;
			try {
				data = JSON.parse(await readBody(req)) as Omit<MockUser, "id">;
			} catch {
				return send(res, 400, { error: "the body must be JSON" });
			}
			if (typeof data?.name !== "string" || typeof data.email !== "string") {
				return send(res, 400, { error: "name and email are required strings" });
			}
			return send(res, 200, mock.upsertUser(id, data));
		}
		if (!match[2] && method === "DELETE") {
			if (!mock.deleteUser(id))
				return send(res, 404, { error: "unknown user" });
			res.writeHead(204).end();
			return;
		}
	}
	return send(res, 404, { error: "not_found" });
}

export type RunningMockOidc = {
	mock: MockOidc;
	server: Server;
	url: string;
	close(): Promise<void>;
};

/** Starts the mock on `host:port` (port 0 picks a free port). */
export async function startMockOidc(
	options: MockOidcOptions,
	listen: { port: number; host: string },
): Promise<RunningMockOidc> {
	const mock = new MockOidc(options);
	const server = createServer((req, res) => {
		handle(mock, req, res).catch((error: unknown) => {
			send(res, 500, {
				error: "server_error",
				error_description: String(error),
			});
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(listen.port, listen.host, resolve);
	});
	const { port } = server.address() as AddressInfo;
	return {
		mock,
		server,
		url: `http://${listen.host.includes(":") ? `[${listen.host}]` : listen.host}:${port}`,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}
