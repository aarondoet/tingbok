import type { Page } from "@playwright/test";
import { expect, test } from "./test.ts";

const LIGHT = "rgb(255, 255, 255)";
const DARK = "rgb(17, 25, 40)";

/** Records the page's background colour in the first animation frame, before the first paint. */
async function recordFirstPaint(page: Page) {
	await page.addInitScript(() => {
		requestAnimationFrame(() => {
			(window as unknown as { firstPaint: string }).firstPaint =
				getComputedStyle(document.documentElement).backgroundColor;
		});
	});
}

const firstPaint = (page: Page) =>
	page.waitForFunction(
		() => (window as unknown as { firstPaint?: string }).firstPaint,
	);

const cases = [
	{ stored: "light", system: "dark", expected: LIGHT },
	{ stored: "dark", system: "light", expected: DARK },
	{ stored: "system", system: "dark", expected: DARK },
	{ stored: null, system: "dark", expected: DARK },
	{ stored: null, system: "light", expected: LIGHT },
	{ stored: "blocked", system: "dark", expected: DARK },
] as const;

for (const { stored, system, expected } of cases) {
	test(
		`the first paint has the right colours (stored: ${stored ?? "nothing"}, system: ${system})`,
		{ tag: ["@smoke"] },
		async ({ page, context }) => {
			const warnings: string[] = [];
			page.on("console", (message) => {
				if (/hydrat/i.test(message.text())) warnings.push(message.text());
			});
			await page.emulateMedia({ colorScheme: system });
			if (stored === "blocked") {
				await page.addInitScript(() => {
					Object.defineProperty(window, "localStorage", {
						get() {
							throw new DOMException("Storage is blocked", "SecurityError");
						},
					});
				});
			} else if (stored !== null) {
				await page.addInitScript((value) => {
					localStorage.setItem("theme", value);
				}, stored);
			}
			await recordFirstPaint(page);
			await page.goto("/");
			expect(await (await firstPaint(page)).jsonValue()).toBe(expected);
			await page.waitForLoadState("networkidle");
			expect(warnings).toEqual([]);
			expect((await context.cookies()).some((c) => c.name === "theme")).toBe(
				false,
			);
		},
	);
}

test("the toggle changes the theme and keeps it", async ({ page }) => {
	await page.emulateMedia({ colorScheme: "light" });
	await page.goto("/");
	// The button cycles: as the system, light, dark.
	const toggle = page.getByRole("button", { name: /^Theme: / });
	await toggle.click();
	await expect(toggle).toHaveAccessibleName("Theme: light");
	await toggle.click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
	await recordFirstPaint(page);
	await page.reload();
	expect(await (await firstPaint(page)).jsonValue()).toBe(DARK);
	await expect(page.getByRole("button", { name: "Theme: dark" })).toBeVisible();
});

test(
	"without JavaScript the page follows the system and shows no toggle",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		await page.emulateMedia({ colorScheme: "dark" });
		await page.goto("/");
		// Playwright can still read the page when the page's own scripts are disabled.
		expect(
			await page
				.locator("html")
				.evaluate((html) => getComputedStyle(html).backgroundColor),
		).toBe(DARK);
		await expect(page.locator("html")).not.toHaveAttribute("data-theme");
	},
);

test(
	"the toggle is shown only with JavaScript",
	{ tag: ["@no-js"] },
	async ({ page, javaScriptEnabled }) => {
		await page.goto("/");
		const toggle = page.getByLabel("Theme");
		if (javaScriptEnabled) await expect(toggle).toBeVisible();
		else await expect(toggle).toBeHidden();
	},
);
