import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { test } from "./test.ts";

/*
 * The calendar plugin's two panels: a member's own calendar accounts and what they receive, on the settings
 * page, and the instance's calendar settings and shared accounts, on the admin plugins page. Both panels are
 * rendered by the client, so the tests wait for hydration. No account is added here: the server accepts only
 * https:// calendar servers with public addresses, and the end-to-end instance has none.
 */

/** Signs `page` in as a new member, with or without the admin group. */
async function signInAsMember(
	page: Parameters<typeof signInAs>[0],
	{ admin }: { admin: boolean },
) {
	const suffix = randomUUID().slice(0, 8);
	const email = `calendar-${suffix}@example.org`;
	await upsertMockUser({
		name: `Cara Calendar ${suffix}`,
		email,
		...(admin ? { groups: ["admin"] } : {}),
	});
	await signInAs(page, email);
}

for (const {
	locale,
	browser,
	accounts,
	whatYouReceive,
	settings,
	removeMode,
	sharedAccounts,
	noscript,
} of [
	{
		locale: "en",
		browser: "en-GB",
		accounts: "Calendar accounts",
		whatYouReceive: "What you receive",
		settings: "Calendar settings",
		removeMode: "When an event is removed",
		sharedAccounts: "Shared accounts",
		noscript:
			"The admin screens of some plugins need JavaScript. Without it, they cannot be used here.",
	},
	{
		locale: "de",
		browser: "de-DE",
		accounts: "Kalenderkonten",
		whatYouReceive: "Was du erhältst",
		settings: "Kalendereinstellungen",
		removeMode: "Wenn ein Termin entfernt wird",
		sharedAccounts: "Gemeinsame Konten",
		noscript:
			"Die Verwaltungsbereiche einiger Plugins brauchen JavaScript. Ohne JavaScript lassen sie sich hier nicht nutzen.",
	},
] as const) {
	test.describe(`the calendar panels in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`a member sees the calendar settings and is accessible (${theme})`, async ({
				page,
				gotoHydrated,
				expectAccessible,
			}) => {
				await page.emulateMedia({ colorScheme: theme });
				await signInAsMember(page, { admin: false });
				await gotoHydrated("/settings");
				await expect(
					page.getByRole("heading", { level: 2, name: accounts, exact: true }),
				).toBeVisible();
				await expect(
					page.getByRole("heading", {
						level: 2,
						name: whatYouReceive,
						exact: true,
					}),
				).toBeVisible();
				await expectAccessible();
			});

			test(`an admin sees the calendar settings and is accessible (${theme})`, async ({
				page,
				gotoHydrated,
				expectAccessible,
			}) => {
				await page.emulateMedia({ colorScheme: theme });
				await signInAsMember(page, { admin: true });
				await gotoHydrated("/admin/plugins");
				await expect(
					page.getByRole("heading", { level: 2, name: settings, exact: true }),
				).toBeVisible();
				await expect(page.getByText(removeMode, { exact: true })).toBeVisible();
				await expect(
					page.getByRole("heading", {
						level: 2,
						name: sharedAccounts,
						exact: true,
					}),
				).toBeVisible();
				await expectAccessible();
			});
		}

		test(
			"the admin page explains that the admin screens need JavaScript",
			{ tag: ["@no-js"] },
			async ({ page, expectAccessible }, testInfo) => {
				// The no-js project runs this with JavaScript disabled; the chromium project has JavaScript on,
				// where the notice is hidden and axe cannot run in a page without scripts.
				test.skip(
					testInfo.project.name !== "no-js",
					"runs in the no-js project",
				);
				await signInAsMember(page, { admin: true });
				await page.goto("/admin/plugins");
				await expect(page.getByText(noscript, { exact: true })).toBeVisible();
				await expectAccessible();
			},
		);
	});
}
