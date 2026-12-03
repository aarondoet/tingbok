/**
 * Signing in on several instances, as a browser behind a load balancer would: a cookie jar and
 * requests to one instance at a time, through the mock OIDC provider.
 */
import { expect } from "vitest";
import type { MockUser, RunningMockOidc } from "@tingbok/mock-oidc";
import type { Instance } from "./harness.ts";

/** Where users believe the app is: every instance is configured with it, as behind a proxy. */
export const PUBLIC_URL = "http://localhost:4173";

/** A cookie jar: `Set-Cookie` headers in, a `Cookie` header out. */
export function jar() {
	const cookies = new Map<string, string>();
	return {
		take(response: Response) {
			for (const line of response.headers.getSetCookie()) {
				const [pair] = line.split(";");
				const at = pair!.indexOf("=");
				const value = pair!.slice(at + 1);
				if (value === "" || /max-age=0/i.test(line)) {
					cookies.delete(pair!.slice(0, at));
				} else cookies.set(pair!.slice(0, at), value);
			}
		},
		header: () =>
			[...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
	};
}
export type Jar = ReturnType<typeof jar>;

/** A request to `instance` for a path of the app, as the browser at `address` would send it. */
export function send(
	instance: Instance,
	path: string,
	{
		cookies,
		address,
		form,
	}: { cookies: Jar; address: string; form?: Record<string, string> },
): Promise<Response> {
	return fetch(`${instance.url}${path}`, {
		method: form ? "POST" : "GET",
		redirect: "manual",
		headers: {
			// As a browser navigating: SvelteKit takes a POST that accepts anything for a JSON action call.
			accept: "text/html",
			cookie: cookies.header(),
			"x-forwarded-for": address,
			...(form ? { origin: PUBLIC_URL } : {}),
		},
		body: form ? new URLSearchParams(form) : undefined,
	});
}

/** Starts signing in on `instance`; returns its answer (a redirect to the provider or the sign-in page). */
export async function startSignIn(
	instance: Instance,
	cookies: Jar,
	address: string,
) {
	const response = await send(instance, "/auth/sign-in", {
		cookies,
		address,
		form: { redirect: "/" },
	});
	cookies.take(response);
	expect(response.status).toBe(303);
	return response.headers.get("location")!;
}

/**
 * Signs the mock provider's user `id` in: starts on `start`, comes back from the provider to
 * `finish`. Returns the cookie jar with the session.
 */
export async function signIn(
	mock: RunningMockOidc,
	id: string,
	start: Instance,
	finish: Instance,
	address = "198.51.100.1",
): Promise<Jar> {
	const cookies = jar();
	const authorize = new URL(await startSignIn(start, cookies, address));
	expect(authorize.origin).toBe(mock.url);
	authorize.searchParams.set("mock_user", id);
	const callback = new URL(
		(await fetch(authorize, { redirect: "manual" })).headers.get("location")!,
	);
	expect(callback.origin).toBe(PUBLIC_URL);
	const done = await send(finish, `${callback.pathname}${callback.search}`, {
		cookies,
		address,
	});
	expect(done.status).toBe(302);
	expect(done.headers.get("location")).toBe("/");
	cookies.take(done);
	return cookies;
}

/** Creates a user at the mock provider (with an empty groups claim unless given). */
export function mockUser(
	mock: RunningMockOidc,
	id: string,
	data: Omit<MockUser, "id">,
): MockUser {
	return mock.mock.upsertUser(id, { groups: [], ...data });
}
