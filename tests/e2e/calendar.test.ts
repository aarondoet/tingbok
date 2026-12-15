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
	feed,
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
		feed: {
			heading: "Calendar feed",
			create: "Create feed link",
			webcal: "Subscription link (calendar app)",
			https: "Subscription link (web address)",
			rotate: "Rotate link",
			created: "The feed link was created.",
			rotated: "The feed link was rotated. The old link no longer works.",
		},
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
		feed: {
			heading: "Kalender-Feed",
			create: "Feed-Link erstellen",
			webcal: "Abo-Link (Kalender-App)",
			https: "Abo-Link (Webadresse)",
			rotate: "Link erneuern",
			created: "Der Feed-Link wurde erstellt.",
			rotated:
				"Der Feed-Link wurde erneuert. Der alte Link funktioniert nicht mehr.",
		},
	},
] as const) {
	test.describe(`the calendar panels in ${locale}`, () => {
		test.use({ locale: browser });

		test("a member creates a feed link, sees it once and rotates it after a confirmation", async ({
			page,
			gotoHydrated,
			expectAccessible,
		}) => {
			await signInAsMember(page, { admin: false });
			await gotoHydrated("/settings");
			await expect(
				page.getByRole("heading", {
					level: 2,
					name: feed.heading,
					exact: true,
				}),
			).toBeVisible();
			await page
				.getByRole("button", { name: feed.create, exact: true })
				.click();
			const webcal = page.getByRole("textbox", {
				name: feed.webcal,
				exact: true,
			});
			const https = page.getByRole("textbox", {
				name: feed.https,
				exact: true,
			});
			await expect(webcal).toHaveValue(/^webcal:\/\/.+\/feed\/.+\.ics$/);
			await expect(page.getByText(feed.created, { exact: true })).toBeVisible();

			// The https address of the same feed answers with the calendar text.
			const firstHttps = await https.inputValue();
			const feedResponse = await page.request.get(firstHttps);
			expect(feedResponse.status()).toBe(200);
			expect(feedResponse.headers()["content-type"]).toBe(
				"text/calendar; charset=utf-8",
			);
			expect(await feedResponse.text()).toContain("BEGIN:VCALENDAR");
			await expectAccessible();

			await page
				.getByRole("button", { name: feed.rotate, exact: true })
				.click();
			await page
				.getByRole("dialog")
				.getByRole("button", { name: feed.rotate, exact: true })
				.click();
			await expect(page.getByText(feed.rotated, { exact: true })).toBeVisible();
			await expect(https).not.toHaveValue(firstHttps);
			// The old address no longer answers; the new one does.
			expect((await page.request.get(firstHttps)).status()).toBe(404);
			expect((await page.request.get(await https.inputValue())).status()).toBe(
				200,
			);
		});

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
