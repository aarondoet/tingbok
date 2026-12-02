import { readdirSync } from "node:fs";
import { expect, test } from "./test.ts";

/** The names of the gallery examples beside the components, as the gallery lists them. */
const examples = (dir: string) =>
	readdirSync(dir)
		.filter((file) => file.endsWith(".example.svelte"))
		.map((file) => file.slice(0, -".example.svelte".length));

const EXAMPLES = [
	...examples("packages/plugin-sdk/src/ui"),
	...examples("src/lib/components"),
];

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
				expect(rendered.toSorted()).toEqual(EXAMPLES.toSorted());
				await expectAccessible();
			});
		}
	});
}
