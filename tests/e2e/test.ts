import { test as base } from "@playwright/test";
import { expectNoAxeViolations } from "../helpers/axe-e2e.ts";
import { loginAs, type TestUser } from "../helpers/login.ts";

/** The e2e `test` with the project's fixtures. Tag journeys with @smoke and @no-js as needed. */
export const test = base.extend<{
	loginAs: (user: TestUser) => Promise<void>;
	expectAccessible: () => Promise<void>;
}>({
	loginAs: async ({ page }, use) => {
		await use((user) => loginAs(page, user));
	},
	expectAccessible: async ({ page }, use) => {
		await use(() => expectNoAxeViolations(page));
	},
});

export { expect } from "@playwright/test";
