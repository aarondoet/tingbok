import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

test.describe("user language settings", () => {
	test(
		"change the saved language without JavaScript and use it in another browser session",
		{ tag: "@no-js" },
		async ({ page, browser }) => {
			const email = `settings-${crypto.randomUUID()}@example.org`;
			await upsertMockUser({ name: "Ida Setting", email });
			await signInAs(page, email);
			await page.goto("/settings");
			await expect(page.locator("html")).toHaveAttribute("lang", "en");

			const settings = page.getByRole("main");
			await settings.getByLabel("Language").selectOption("de");
			await settings.getByRole("button", { name: "Change language" }).click();
			await expect(page.locator("html")).toHaveAttribute("lang", "de");
			await expect(
				page.getByRole("heading", { level: 1, name: "Einstellungen" }),
			).toBeVisible();

			const otherContext = await browser.newContext({ locale: "en-GB" });
			try {
				const otherPage = await otherContext.newPage();
				await signInAs(otherPage, email);
				await expect(otherPage.locator("html")).toHaveAttribute("lang", "de");
				await expect(otherPage.getByRole("heading", { level: 1 })).toHaveText(
					"Startseite",
				);
			} finally {
				await otherContext.close();
			}
		},
	);
});
