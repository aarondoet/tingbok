import type { Browser, Page } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The sessions page: every browser the user is signed in on, and signing out everywhere else.
 * The confirmation dialog needs JavaScript; without it the form is sent straight away.
 */

const FIREFOX =
	"Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";

/**
 * Signs a new user in on `page` and on a second browser (Firefox on Linux, from an address of its
 * own), so that the user has two sessions. Returns the second browser's page and its address.
 */
async function signedInTwice(
	page: Page,
	browser: Browser,
): Promise<{ elsewhere: Page; address: string }> {
	const email = `sven-${randomUUID()}@example.org`;
	await upsertMockUser({ name: "Sven Sessions", email });
	await signInAs(page, email);
	const address = `10.${[...randomBytes(3)].join(".")}`;
	const other = await browser.newContext({
		userAgent: FIREFOX,
		extraHTTPHeaders: { "x-forwarded-for": address },
	});
	const elsewhere = await other.newPage();
	await signInAs(elsewhere, email);
	return { elsewhere, address };
}

/** The other browser has been signed out: the sessions page sends it to sign in. */
async function expectSignedOut(elsewhere: Page) {
	await elsewhere.goto("/account/sessions");
	await expect(elsewhere).toHaveURL(/\/login\?redirect=%2Faccount%2Fsessions/);
	await elsewhere.context().close();
}

test(
	"the settings sidebar links to the sessions page, which lists every session",
	{ tag: ["@no-js"] },
	async ({ page, browser, expectAccessible }) => {
		const { elsewhere, address } = await signedInTwice(page, browser);
		await page.goto("/settings");
		await page
			.getByRole("complementary", { name: "Settings" })
			.getByRole("link", { name: "Sessions" })
			.click();
		await expect(page).toHaveURL("/account/sessions");
		await expect(page).toHaveTitle("Sessions · Tingbok");
		const rows = page
			.getByRole("table", { name: "Active sessions" })
			.getByRole("row");
		await expect(rows).toHaveCount(3);
		await expect(rows.nth(1)).toContainText("This browser");
		await expect(rows.nth(2)).toContainText("Firefox on Linux");
		await expect(rows.nth(2)).toContainText(address);
		await expectAccessible();
		await elsewhere.context().close();
	},
);

test(
	"signing out everywhere else asks first and keeps this browser signed in",
	{ tag: ["@smoke"] },
	async ({ page, browser, gotoHydrated, expectAccessible }) => {
		const { elsewhere } = await signedInTwice(page, browser);
		await gotoHydrated("/account/sessions");
		const action = page.getByRole("button", {
			name: "Sign out everywhere else",
		});
		await action.click();
		const dialog = page.getByRole("dialog", {
			name: "Sign out on every other browser?",
		});
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
		await expectAccessible();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByRole("row")).toHaveCount(3);

		await action.click();
		await dialog
			.getByRole("button", { name: "Sign out everywhere else" })
			.click();
		await expect(page.getByRole("main").getByRole("status")).toHaveText(
			"Signed out on 1 other session.",
		);
		await expect(page.getByRole("row")).toHaveCount(2);
		await expect(
			page.getByText("You are not signed in anywhere else."),
		).toBeVisible();
		await expectSignedOut(elsewhere);
		await page.reload();
		await expect(page.getByRole("row")).toHaveCount(2);
	},
);

test.describe("without JavaScript", () => {
	test.use({ javaScriptEnabled: false });

	test(
		"signing out everywhere else is a plain form post",
		{ tag: ["@no-js"] },
		async ({ page, browser }) => {
			const { elsewhere } = await signedInTwice(page, browser);
			await page.goto("/account/sessions");
			await page
				.getByRole("button", { name: "Sign out everywhere else" })
				.click();
			await expect(page.getByRole("main").getByRole("status")).toHaveText(
				"Signed out on 1 other session.",
			);
			await expect(page.getByRole("row")).toHaveCount(2);
			await expectSignedOut(elsewhere);
		},
	);
});

test(
	"anonymous visitors sign in first",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		await page.goto("/account/sessions");
		await expect(page).toHaveURL("/login?redirect=%2Faccount%2Fsessions");
	},
);

for (const { locale, browser, title } of [
	{ locale: "en", browser: "en-GB", title: "Sessions" },
	{ locale: "de", browser: "de-DE", title: "Anmeldungen" },
] as const) {
	test.describe(`the sessions page in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`has one heading, a title and no violations (${theme})`, async ({
				page,
				loginAs,
				expectAccessible,
			}) => {
				await page.emulateMedia({ colorScheme: theme });
				await loginAs({
					name: "Lena Light",
					email: `lena-${randomUUID()}@example.org`,
				});
				await page.goto("/account/sessions");
				await expect(page.locator("html")).toHaveAttribute("lang", locale);
				await expect(page).toHaveTitle(`${title} · Tingbok`);
				await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
				await expectAccessible();
			});
		}
	});
}
