import type { Page } from "@playwright/test";

/** A user to sign in as through the mock OIDC provider: any name, email and groups. */
export type TestUser = {
	name: string;
	email: string;
	groups?: string[];
	/** Further claims, nested objects allowed. */
	claims?: Record<string, unknown>;
};

/**
 * Signs `page` in as `user` through the mock OIDC provider.
 * Stub: the mock OIDC provider and the sign-in flow do not exist yet.
 */
export const loginAs: (
	page: Page,
	user: TestUser,
) => Promise<void> = async () => {
	throw new Error(
		"loginAs is not available yet; it arrives with the mock OIDC provider.",
	);
};
