import { expect, test } from "./test.ts";

test.describe("language", () => {
	test.use({ locale: "de-DE" });

	test(
		"the page follows Accept-Language, and the picker switches the server-rendered language",
		{ tag: ["@smoke", "@no-js"] },
		async ({ page, context }) => {
			await page.goto("/");
			await expect(page.locator("html")).toHaveAttribute("lang", "de");
			const picker = page.getByLabel("Sprache");
			await expect(picker.locator("option")).toHaveText([
				/^Deutsch 100\s?%$/,
				/^English \(Englisch\) 100\s?%$/,
			]);
			await picker.selectOption("en");
			await page.getByRole("button", { name: "Sprache ändern" }).click();

			await expect(page.getByLabel("Language")).toBeVisible();
			await expect(page.locator("html")).toHaveAttribute("lang", "en");
			const cookies = await context.cookies();
			expect(cookies.find((c) => c.name === "locale")?.value).toBe("en");

			// A new request is rendered in English on the server: no flash of German.
			const html = await (await page.request.get("/")).text();
			expect(html).toContain('<html lang="en" dir="ltr">');
			expect(html).toContain("Change language");
		},
	);
});
