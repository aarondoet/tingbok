import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";

/** The mock OIDC provider the e2e tests sign in through (started by playwright.config.ts). */
export const MOCK_OIDC_URL =
	process.env.MOCK_OIDC_URL ?? "http://localhost:4010";

/** A user to sign in as through the mock OIDC provider: any name, email and groups. */
export type TestUser = {
	name: string;
	email: string;
	groups?: string[];
	/** Further claims, nested objects allowed. */
	claims?: Record<string, unknown>;
};

/**
 * Creates (or replaces) a user at the mock OIDC provider under a unique id, so parallel tests never
 * share one, and returns that id.
 */
export async function upsertMockUser(
	user: TestUser,
	id = `e2e-${randomUUID()}`,
): Promise<string> {
	const response = await fetch(
		`${MOCK_OIDC_URL}/__mock/users/${encodeURIComponent(id)}`,
		{
			method: "PUT",
			body: JSON.stringify(user),
		},
	);
	if (!response.ok)
		throw new Error(
			`The mock OIDC provider refused the user: ${response.status}`,
		);
	return id;
}

/**
 * Signs `page` in as `user` through the mock OIDC provider.
 * Not available yet: the mock exists, but the app has no sign-in yet. Once it has, this upserts the
 * user (`upsertMockUser`), follows the app's sign-in link with `mock_user=<id>` and caches the
 * resulting storage state.
 */
export const loginAs: (
	page: Page,
	user: TestUser,
) => Promise<void> = async () => {
	throw new Error(
		"loginAs is not available yet: the app has no sign-in yet (it arrives with authentication).",
	);
};
