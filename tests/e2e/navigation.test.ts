import { randomUUID } from "node:crypto";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The navigation: the main sections in the header, the "More" menu, the account menu and the
 * sidebars of the settings and the administration. The menus work without JavaScript too.
 */

test(
	"a signed-in user reaches the sections from the header, the More menu and the account menu",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		const suffix = randomUUID().slice(0, 8);
		const name = `Nora Nav ${suffix}`;
		const email = `nora-${suffix}@example.org`;
		await upsertMockUser({ name, email });
		await signInAs(page, email);
		await page.goto("/");

		const nav = page.getByRole("navigation", { name: "Main" });
		await expect(nav.getByRole("link", { name: "Protocols" })).toBeVisible();
		await nav.getByRole("button", { name: "More" }).click();
		await nav.getByRole("menuitem", { name: "Meeting types" }).click();
		await expect(page).toHaveURL("/meeting-types");
		await expect(
			page.getByRole("heading", { level: 1, name: "Meeting types" }),
		).toBeVisible();

		const banner = page.getByRole("banner");
		await banner.getByRole("button", { name }).click();
		await expect(
			page.getByRole("menuitem", { name: "Administration" }),
		).toHaveCount(0);
		await page.getByRole("menuitem", { name: "Settings" }).click();
		await expect(page).toHaveURL("/settings");
		await expect(
			page
				.getByRole("complementary", { name: "Settings" })
				.getByRole("link", { name: "Preferences" }),
		).toHaveAttribute("aria-current", "page");
	},
);

test("an administrator moves between the administration sections in the sidebar", async ({
	page,
	expectAccessible,
}) => {
	const suffix = randomUUID().slice(0, 8);
	const name = `Ada Admin ${suffix}`;
	await upsertMockUser({
		name,
		email: `ada-${suffix}@example.org`,
		groups: ["admin"],
	});
	await signInAs(page, `ada-${suffix}@example.org`);
	await page.goto("/");

	await page.getByRole("banner").getByRole("button", { name }).click();
	await page.getByRole("menuitem", { name: "Administration" }).click();
	await expect(page).toHaveURL("/admin/plugins");

	const sidebar = page.getByRole("complementary", { name: "Administration" });
	await expect(sidebar.getByRole("link", { name: "Plugins" })).toHaveAttribute(
		"aria-current",
		"page",
	);
	await sidebar.getByRole("link", { name: "Audit log" }).click();
	await expect(page).toHaveURL("/admin/audit");
	await expect(
		sidebar.getByRole("link", { name: "Audit log" }),
	).toHaveAttribute("aria-current", "page");
	await expectAccessible();
});
