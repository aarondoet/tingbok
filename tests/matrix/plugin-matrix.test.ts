import type { APIRequestContext } from "@playwright/test";
import { draftProtocol, signInAdmin } from "../e2e/draft.ts";
import { expect, test } from "../e2e/test.ts";
import { CONFIGURATIONS, SURFACES } from "./configurations.ts";

/*
 * The plugin matrix (P8-10): for each configuration of `configurations.ts`, the two instances run exactly
 * those built-in plugins, and an administrator's smoke journey works on them. The journey creates a meeting
 * type and a protocol, publishes it on the first instance and downloads its stored PDF from the second; the
 * pages of the plugins answer 200 while enabled and 404 while not, and the navigation links only the enabled
 * ones. Each configuration is one test, run in order on one worker: the plugins of the server change between
 * them through the test route, as an administrator's changes do, and every change must reach both instances.
 */

/** The second instance: the e2e server starts it on the port after the first. */
function secondInstance(first: string): string {
	const url = new URL(first);
	url.port = String(Number(url.port) + 1);
	return url.origin;
}

/** Enables exactly `plugins` on the instance at `base` (the test route disables the others). */
async function activate(
	request: APIRequestContext,
	base: string,
	plugins: readonly string[],
): Promise<void> {
	const response = await request.get(
		`${base}/test/plugin-pages?active=${encodeURIComponent(plugins.join(","))}`,
	);
	expect(
		response.status(),
		`enabling ${plugins.join(", ") || "no plugin"}`,
	).toBe(200);
}

/** The built-in plugins the instance at `base` reports as active, sorted. */
async function activePlugins(
	request: APIRequestContext,
	base: string,
): Promise<string[]> {
	const response = await request.get(`${base}/test/plugin-pages`);
	expect(response.status()).toBe(200);
	const body = (await response.json()) as { active: string[] };
	return [...body.active].sort();
}

const CALENDAR_SETTINGS_HEADING = "Calendar accounts";

test.describe("plugin matrix", () => {
	for (const configuration of CONFIGURATIONS) {
		test(
			configuration.name,
			async ({ page, request, baseURL, gotoHydrated, expectAccessible }) => {
				const first = baseURL!;
				const second = secondInstance(first);
				const enabled = new Set(configuration.plugins);

				await activate(request, first, configuration.plugins);
				const expected = [...configuration.plugins].sort();
				await expect
					.poll(() => activePlugins(request, first), { timeout: 15_000 })
					.toEqual(expected);
				await expect
					.poll(() => activePlugins(request, second), { timeout: 15_000 })
					.toEqual(expected);

				// The journey: draft, publish on the first instance, stored PDF from the second.
				await signInAdmin(page, "Mara Matrix");
				const path = await draftProtocol(page);
				await page.getByRole("button", { name: "Publish…" }).click();
				await page
					.getByRole("dialog")
					.getByRole("button", { name: "Publish protocol" })
					.click();
				await expect(
					page.getByText("This protocol is published and cannot be edited."),
				).toBeVisible();
				await expectAccessible();

				const pdf = await page.request.get(`${second}${path}/export.pdf`);
				expect(pdf.status()).toBe(200);
				expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");

				// Each plugin's pages: served while enabled, not found while not, on both instances.
				for (const surface of SURFACES) {
					for (const base of [first, second]) {
						for (const pagePath of surface.paths) {
							const response = await page.request.get(`${base}${pagePath}`, {
								failOnStatusCode: false,
								maxRedirects: 0,
							});
							expect(response.status(), `${pagePath} on ${base}`).toBe(
								enabled.has(surface.plugin) ? 200 : 404,
							);
						}
					}
				}

				// The navigation links exactly the enabled plugins' pages.
				await gotoHydrated("/");
				const links = await page
					.getByRole("navigation")
					.locator('a[href^="/x/builtin/"]')
					.evaluateAll((anchors) =>
						anchors.map((anchor) => anchor.getAttribute("href") ?? ""),
					);
				const navigation = SURFACES.filter(
					(surface) => enabled.has(surface.plugin) && surface.nav,
				).flatMap((surface) => surface.nav ?? []);
				expect([...new Set(links)].sort()).toEqual(navigation.sort());

				// The user settings of the calendar, which only the calendar plugin adds.
				await gotoHydrated("/settings");
				const calendarHeading = page.getByRole("heading", {
					name: CALENDAR_SETTINGS_HEADING,
				});
				if (enabled.has("builtin:calendar")) {
					await expect(calendarHeading).toBeVisible();
				} else {
					await expect(calendarHeading).toHaveCount(0);
				}
			},
		);
	}
});
