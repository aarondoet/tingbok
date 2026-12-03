import type { BrowserContext, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

/** The mock OIDC provider the e2e tests sign in through (started by playwright.config.ts). */
export const MOCK_OIDC_URL =
	process.env.MOCK_OIDC_URL ?? "http://localhost:4010";

/** A user to sign in as through the mock OIDC provider: any name, email and groups. */
export type TestUser = {
	name: string;
	email: string;
	/**
	 * The groups claim. Left out, the user gets an empty list; set it to `undefined` explicitly to
	 * send no groups claim at all (the "no groups received" page).
	 */
	groups?: string[] | undefined;
	/** Further claims, nested objects allowed. */
	claims?: Record<string, unknown>;
};

/**
 * Creates (or replaces) a user at the mock OIDC provider under a unique id, so parallel tests never
 * share one, and returns that id. A user without `groups` gets an empty groups claim.
 */
export async function upsertMockUser(
	user: TestUser,
	id = `e2e-${randomUUID()}`,
): Promise<string> {
	const response = await fetch(
		`${MOCK_OIDC_URL}/__mock/users/${encodeURIComponent(id)}`,
		{
			method: "PUT",
			body: JSON.stringify("groups" in user ? user : { ...user, groups: [] }),
		},
	);
	if (!response.ok)
		throw new Error(
			`The mock OIDC provider refused the user: ${response.status}`,
		);
	return id;
}

/**
 * Signs `page` in through the app's sign-in page as the mock provider's user with `email` (which
 * must be unique among the mock's users): starts signing in, then picks that user on the mock's
 * sign-in page. Works with and without JavaScript. Returns once the browser is back in the app.
 */
export async function signInAs(page: Page, email: string): Promise<void> {
	await page.goto("/login");
	await page.getByRole("main").getByRole("button").click();
	await page
		.getByRole("listitem")
		.filter({ hasText: email })
		.getByRole("button")
		.click();
	await page.waitForURL(
		(url) =>
			url.origin !== new URL(MOCK_OIDC_URL).origin && url.pathname !== "/login",
	);
}

type Cookies = Awaited<ReturnType<BrowserContext["cookies"]>>;

/** Sessions already made in this worker, by user: a repeated `loginAs` reuses the cookies. */
const sessions = new Map<string, Cookies>();

/**
 * Signs `page` in as `user`: creates the user at the mock OIDC provider under a unique id and signs
 * in as it (`signInAs`; the email must be unique). The session cookies are cached per user in the worker, so signing in as
 * the same user again only sets them.
 * Afterwards the page shows wherever the sign-in returned to (the start page).
 */
export async function loginAs(page: Page, user: TestUser): Promise<void> {
	const key = JSON.stringify(user);
	const cached = sessions.get(key);
	if (cached) {
		await page.context().addCookies(cached);
		await page.goto("/");
		return;
	}
	await upsertMockUser(user);
	await signInAs(page, user.email);
	sessions.set(key, await page.context().cookies());
}
