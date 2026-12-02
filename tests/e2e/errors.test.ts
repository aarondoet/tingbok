import { readFileSync } from "node:fs";
import { expect, test } from "./test.ts";

const CASES = [
	{
		path: "/no-such-page",
		status: 404,
		en: "Page not found",
		de: "Seite nicht gefunden",
	},
	{ path: "/test/error/403", status: 403, en: "No access", de: "Kein Zugriff" },
	{
		path: "/test/error/crash",
		status: 500,
		en: "Something went wrong",
		de: "Etwas ist schiefgegangen",
	},
] as const;

for (const { path, status, en, de } of CASES) {
	for (const { locale, browser, title, home } of [
		{ locale: "en", browser: "en-GB", title: en, home: "Go to the home page" },
		{ locale: "de", browser: "de-DE", title: de, home: "Zur Startseite" },
	]) {
		test.describe(`the ${status} page in ${locale}`, () => {
			test.use({ locale: browser });

			for (const theme of ["light", "dark"] as const) {
				test(
					`is localised, framed and accessible (${theme})`,
					{
						tag:
							theme === "light" && locale === "en" ? ["@smoke", "@no-js"] : [],
					},
					async ({ page, expectAccessible }) => {
						await page.emulateMedia({ colorScheme: theme });
						const response = await page.goto(path);
						expect(response?.status()).toBe(status);
						await expect(page).toHaveTitle(`${title} · Tingbok`);
						await expect(page.getByRole("heading", { level: 1 })).toHaveText(
							title,
						);
						await expect(page.getByRole("navigation").first()).toBeAttached();
						await expect(page.getByRole("contentinfo")).toBeVisible();
						await expectAccessible();
						await page
							.getByRole("main")
							.getByRole("link", { name: home })
							.click();
						await expect(page).toHaveURL("/");
					},
				);
			}
		});
	}
}

test.describe("the static fallback error page", () => {
	const html = readFileSync("src/error.html", "utf8")
		.replaceAll("%sveltekit.status%", "500")
		.replaceAll("%sveltekit.error.message%", "Internal Error");

	for (const theme of ["light", "dark"] as const) {
		test(`says it in English and German and is accessible (${theme})`, async ({
			page,
			expectAccessible,
		}) => {
			await page.emulateMedia({ colorScheme: theme });
			await page.setContent(html);
			await expect(page).toHaveTitle("Error 500 · Tingbok");
			await expect(page.getByRole("heading", { level: 1 })).toHaveText(
				"Error / Fehler 500",
			);
			await expect(
				page.getByRole("link", { name: "Go to the home page" }),
			).toHaveAttribute("href", "/");
			await expect(
				page.getByRole("link", { name: "Zur Startseite" }),
			).toHaveAttribute("href", "/");
			await expectAccessible();
		});
	}
});
