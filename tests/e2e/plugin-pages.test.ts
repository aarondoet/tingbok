import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/** The sample plugin's client entry registers `/hello` (public) and `/private` (signed-in). */
test.describe("plugin pages", () => {
	test.beforeAll(async ({ request }) => {
		await request.get("/test/plugin-pages?active=fixture:sample");
	});
	test.afterAll(async ({ request }) => {
		await request.get("/test/plugin-pages?active=");
	});

	test(
		"a public plugin page renders for an anonymous visitor, with the public frame",
		{ tag: "@no-js" },
		async ({ page, expectAccessible }) => {
			await page.goto("/p/x/fixture/sample/hello");
			await expect(page.getByRole("heading", { level: 1 })).toHaveText(
				"Sample plugin",
			);
			await expect(page.getByRole("main")).toBeVisible();
			await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
			await expectAccessible();
		},
	);

	test(
		"a page that is not public sends an anonymous visitor to sign in, which returns to it",
		{ tag: "@no-js" },
		async ({ page }) => {
			await page.goto("/p/x/fixture/sample/private");
			await expect(page).toHaveURL(/\/login\?redirect=/);
			await expect(page).toHaveURL(
				/redirect=%2Fp%2Fx%2Ffixture%2Fsample%2Fprivate/,
			);
		},
	);

	test("a page that is not public opens in the app for a signed-in user", async ({
		page,
		expectAccessible,
	}) => {
		const email = `plugin-pages-${crypto.randomUUID()}@example.org`;
		await upsertMockUser({ name: "Pia Plugin", email });
		await signInAs(page, email);
		await page.goto("/p/x/fixture/sample/private");
		await expect(page).toHaveURL(/\/x\/fixture\/sample\/private$/);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(
			"A plugin for the build tests.",
		);
		await expectAccessible();
	});

	test("an unknown plugin page answers 404", async ({ page }) => {
		const response = await page.goto("/p/x/fixture/sample/unknown");
		expect(response?.status()).toBe(404);
	});
});
