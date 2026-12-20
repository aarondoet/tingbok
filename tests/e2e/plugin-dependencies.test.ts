import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { ownAppTest } from "./own-app.ts";

/*
 * The plugins that need another one (P8-1): Attendance needs People. People cannot be disabled while
 * Attendance runs, so an administrator switches Attendance off first; with People off, Attendance cannot be
 * enabled again. The journey runs on an instance of its own, because it changes which plugins run.
 */

const test = ownAppTest(4500);

test("an admin cannot enable Attendance while the People plugin it needs is disabled", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	const suffix = randomUUID().slice(0, 8);
	const email = `plugin-deps-${suffix}@example.org`;
	await upsertMockUser({
		name: `Dora Dependency ${suffix}`,
		email,
		groups: ["admin"],
	});
	await signInAs(page, email);
	await gotoHydrated("/admin/plugins");

	await page.getByRole("button", { name: "Disable Attendance" }).click();
	await page
		.getByRole("dialog", { name: "Disable Attendance?" })
		.getByRole("button", { name: "Disable plugin" })
		.click();
	await expect(
		page.getByRole("button", { name: "Enable Attendance" }),
	).toBeVisible();

	await page.getByRole("button", { name: "Disable People" }).click();
	await page
		.getByRole("dialog", { name: "Disable People?" })
		.getByRole("button", { name: "Disable plugin" })
		.click();
	await expect(
		page.getByRole("button", { name: "Enable People" }),
	).toBeVisible();

	// Attendance needs People: the server refuses the enable with 409, and Attendance stays off. The
	// reason is shown beside the plugin, not on the error page.
	await page.getByRole("button", { name: "Enable Attendance" }).click();
	await expect(
		page.getByRole("row", { name: /Attendance/ }).getByRole("alert"),
	).toHaveText("The plugin cannot run with the plugins that are enabled.");
	await expect(page.getByText("Error 409", { exact: true })).toBeHidden();
	await expect(
		page.getByRole("button", { name: "Enable Attendance" }),
	).toBeVisible();
	await expectAccessible();
});
