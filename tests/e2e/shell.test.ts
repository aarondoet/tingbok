import { expect, test } from "./test.ts";

const LOCALES = [
	{
		locale: "en",
		browser: "en-GB",
		home: "Home",
		skip: "Skip to main content",
	},
	{
		locale: "de",
		browser: "de-DE",
		home: "Startseite",
		skip: "Zum Hauptinhalt springen",
	},
] as const;

for (const { locale, browser, home, skip } of LOCALES) {
	test.describe(`the app shell in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`has its landmarks, one heading, a title and no violations (${theme})`, async ({
				page,
				expectAccessible,
			}) => {
				await page.emulateMedia({ colorScheme: theme });
				await page.goto("/");
				await expect(page).toHaveTitle(`${home} · Tingbok`);
				await expect(page.getByRole("banner")).toBeVisible();
				await expect(
					page.getByRole("navigation").getByRole("link", { name: home }),
				).toHaveAttribute("aria-current", "page");
				await expect(page.getByRole("main")).toBeVisible();
				await expect(page.getByRole("contentinfo")).toContainText(
					/Tingbok \d+\.\d+\.\d+/,
				);
				await expect(page.getByRole("heading", { level: 1 })).toHaveText(home);
				await expect(page.getByRole("link", { name: skip })).toBeAttached();
				await expectAccessible();
			});
		}
	});
}

test(
	"the keyboard reaches the main content in two presses of Tab",
	{ tag: ["@smoke", "@no-js"] },
	async ({ page }) => {
		await page.goto("/");
		await page.keyboard.press("Tab");
		const skip = page.getByRole("link", { name: "Skip to main content" });
		await expect(skip).toBeFocused();
		await expect(skip).toBeInViewport();
		await page.keyboard.press("Enter");
		await expect(page.getByRole("main")).toBeFocused();
		await page.keyboard.press("Tab");
		// The next stop after the main content: nothing in the header comes before it any more.
		expect(
			await page.evaluate(
				() =>
					!document.querySelector("header")!.contains(document.activeElement),
			),
		).toBe(true);
	},
);

test(
	"the shell renders and its links work without JavaScript",
	{ tag: ["@smoke", "@no-js"] },
	async ({ page }) => {
		await page.goto("/test/needs-js");
		await expect(page.getByRole("banner")).toBeVisible();
		await expect(page.getByRole("contentinfo")).toBeVisible();
		await page
			.getByRole("navigation", { name: "Main" })
			.getByRole("link", { name: "Home" })
			.click();
		await expect(page).toHaveURL("/");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Home");
		await page.goto("/test/needs-js");
		await page
			.getByRole("banner")
			.getByRole("link", { name: "Tingbok" })
			.click();
		await expect(page).toHaveURL("/");
	},
);

test(
	"a page that needs JavaScript says so without it and links to the read-only view",
	{ tag: ["@no-js"] },
	async ({ page, javaScriptEnabled, gotoHydrated, expectAccessible }) => {
		await (javaScriptEnabled
			? gotoHydrated("/test/needs-js")
			: page.goto("/test/needs-js"));
		// Playwright's text locators skip <noscript> content, so it is located with CSS and roles.
		const notice = page.locator("main noscript");
		const link = notice.getByRole("link", { name: "Open the read-only view" });
		if (javaScriptEnabled) {
			await page.getByRole("button", { name: "Count: 0" }).click();
			await expect(
				page.getByRole("button", { name: "Count: 1" }),
			).toBeVisible();
			await expect(link).toBeHidden();
		} else {
			await expect(notice.locator("p").first()).toBeVisible();
			expect(await notice.innerText()).toMatch(
				/^This page needs JavaScript\s+Turn on JavaScript in your browser to use it\.\s+Open the read-only view$/,
			);
			await link.click();
			await expect(page).toHaveURL("/");
			await page.goto("/test/needs-js");
		}
		await expectAccessible();
	},
);
