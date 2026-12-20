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
				gotoHydrated,
				expectAccessible,
			}) => {
				await page.addInitScript((choice) => {
					localStorage.setItem("theme", choice);
				}, theme);
				// The date and time fields get their labels when the page hydrates.
				await gotoHydrated("/dev/components");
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

test(
	"the date and time fields are the browser's own without JavaScript",
	{ tag: ["@no-js"] },
	async ({ page, javaScriptEnabled }) => {
		await page.goto("/dev/components");
		for (const [example, type, name, value] of [
			["DatePicker", "date", "date", "2026-12-24"],
			["TimePicker", "time", "start", "02:30"],
		] as const) {
			const section = page.locator(`[data-example="${example}"]`);
			const native = section.locator(`input[type="${type}"][name="${name}"]`);
			const enhanced = section.locator('input[type="text"]').first();
			await expect(native).toHaveValue(value);
			if (javaScriptEnabled) {
				await expect(enhanced).toBeVisible();
				await expect(native).toBeHidden();
			} else {
				await expect(native).toBeVisible();
				await expect(enhanced).toBeHidden();
				// The field's label belongs to the native input.
				await expect(
					section.getByLabel(
						example === "DatePicker" ? "Meeting date" : "Start",
					),
				).toHaveAttribute("type", type);
			}
		}
	},
);
