import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { test } from "./test.ts";

/*
 * The plugin admin (`/admin/plugins`): the bundled plugins with their status, and the settings of the
 * plugins that declare them. The sample plugin runs in the end-to-end build (`global-setup.ts`) and has
 * no settings. Read-only here, because this file must not switch plugins off for the others: the changes
 * are in `plugin-admin-changes.test.ts`, on an instance of its own.
 */

/** Signs `page` in as a new admin, so the page's permission check passes. */
async function signInAsAdmin(page: Parameters<typeof signInAs>[0]) {
	const suffix = randomUUID().slice(0, 8);
	const email = `plugin-admin-${suffix}@example.org`;
	await upsertMockUser({
		name: `Pia Plugin ${suffix}`,
		email,
		groups: ["admin"],
	});
	await signInAs(page, email);
}

for (const { locale, browser, disable, settings, field } of [
	{
		locale: "en",
		browser: "en-GB",
		disable: "Disable Sample plugin",
		settings: "Settings",
		field: "Create a member for every account",
	},
	{
		locale: "de",
		browser: "de-DE",
		disable: "Beispiel-Plugin deaktivieren",
		settings: "Einstellungen",
		field: "Für jedes Konto ein Mitglied anlegen",
	},
] as const) {
	test.describe(`the plugin admin in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`lists the running sample plugin and is accessible (${theme})`, async ({
				page,
				expectAccessible,
			}) => {
				await page.emulateMedia({ colorScheme: theme });
				await signInAsAdmin(page);
				await page.goto("/admin/plugins");
				await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
				await expect(page.getByRole("button", { name: disable })).toBeVisible();
				await expect(
					page.getByRole("heading", { level: 2, name: settings, exact: true }),
				).toBeVisible();
				// The people plugin has settings; the sample plugin has none and shows no form.
				await expect(page.getByText(field, { exact: true })).toBeVisible();
				// The disabled test packs are named by their own texts, not by their message keys.
				await expect(page.locator("body")).not.toContainText("plugin_fixture_");
				await expectAccessible();
			});
		}
	});
}
