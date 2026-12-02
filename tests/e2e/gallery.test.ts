import { GALLERY_EXAMPLES } from "../helpers/gallery.ts";
import { expect, test } from "./test.ts";

const LOCALES = [
	{ locale: "en", browser: "en-GB" },
	{ locale: "de", browser: "de-DE" },
] as const;

for (const { locale, browser } of LOCALES) {
	test.describe(`the component gallery in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`renders every example and is accessible (${theme})`, async ({
				page,
				expectAccessible,
			}) => {
				await page.addInitScript((choice) => {
					localStorage.setItem("theme", choice);
				}, theme);
				await page.goto("/dev/components");
				const html = page.locator("html");
				await expect(html).toHaveAttribute("lang", locale);
				await expect(html).toHaveAttribute("data-theme", theme);
				await expect(
					page.getByRole("heading", { level: 1, name: "Component gallery" }),
				).toBeVisible();
				const rendered = await page
					.locator("[data-example]")
					.evaluateAll((sections) =>
						sections.map((section) => section.getAttribute("data-example")),
					);
				expect(rendered.toSorted()).toEqual(GALLERY_EXAMPLES);
				await expectAccessible();
			});
		}
	});
}
