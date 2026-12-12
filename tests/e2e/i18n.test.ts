import { expect, test } from "./test.ts";

test.describe("language", () => {
	test.use({ locale: "de-DE" });

	test(
		"anonymous visitors fall back to English when their cookie and header are unavailable",
		{ tag: "@no-js" },
		async ({ request }) => {
			const response = await request.get("/", {
				headers: { cookie: "locale=ja", "accept-language": "ja" },
			});
			const html = await response.text();
			expect(response.status()).toBe(200);
			expect(html).toContain('<html lang="en"');
			expect(html).toContain("Home");
		},
	);

	test(
		"the page follows Accept-Language, and the picker switches the server-rendered language",
		{ tag: ["@smoke", "@no-js"] },
		async ({ page, context }) => {
			await page.goto("/");
			await expect(page.locator("html")).toHaveAttribute("lang", "de");
			const picker = page.getByLabel("Sprache");
			// e2e builds also have a partial French test source (its coverage changes with core's messages).
			await expect(picker.locator("option")).toHaveText([
				/^Deutsch 100\s?%$/,
				/^English \(Englisch\) 100\s?%$/,
				/^français \(Französisch\) \d{1,2}\s?%$/,
			]);
			await picker.selectOption("en");
			await page.getByRole("button", { name: "Sprache ändern" }).click();

			await expect(page.getByLabel("Language")).toBeVisible();
			await expect(page.locator("html")).toHaveAttribute("lang", "en");
			const cookies = await context.cookies();
			expect(cookies.find((c) => c.name === "locale")?.value).toBe("en");

			// A new request is rendered in English on the server: no flash of German. The sources are the
			// enabled plugins' (the people plugin and the sample plugin) and the partial French test source
			// (their ids follow the build's plugin sources), then core (0).
			const html = await (await page.request.get("/")).text();
			expect(html).toMatch(
				/<html lang="en" dir="ltr" data-i18n-sources="\d+(,\d+)+,0">/,
			);
			expect(html).toContain("Change language");
		},
	);
});
