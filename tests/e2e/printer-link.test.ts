import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { ownAppTest } from "./own-app.ts";
import { sweep } from "./sweep.ts";

/*
 * The print jobs link of `builtin:printer` (P8-7): it shows only to a user who may print on a printer, so
 * it is absent while no printer is configured and appears once an administrator adds one. The journey
 * starts an instance of its own (as `plugin-admin-changes.test.ts` does), because other journeys switch
 * plugins on the shared one, and the printer may be off there.
 */

/** The first port of the instances here; each parallel worker takes the next one. */
const FIRST_PORT = 4300;

const JOBS = "/x/builtin/printer/jobs";

const test = ownAppTest(FIRST_PORT);

test("the print jobs link appears once a printer is configured, and goes when it is removed", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	const suffix = randomUUID().slice(0, 8);
	const email = `printer-link-${suffix}@example.org`;
	await upsertMockUser({
		name: `Pauline Printer ${suffix}`,
		email,
		groups: ["admin"],
	});
	await signInAs(page, email);
	const name = `Office ${suffix}`;

	// The printer plugin runs on this instance and no printer is configured: no link.
	await gotoHydrated("/");
	await expect(page.locator(`a[href="${JOBS}"]`)).toHaveCount(0);

	// The printer settings: add a printer and save the list.
	await gotoHydrated("/admin/plugins");
	await expect(
		page.getByRole("button", { name: "Disable Printing" }),
	).toBeVisible();
	const panel = page.getByRole("region", { name: "Printers", exact: true });
	await expect(panel).toBeVisible();
	await panel.getByRole("button", { name: "Add printer" }).click();
	await panel.getByRole("textbox", { name: "Name", exact: true }).fill(name);
	await panel
		.getByRole("textbox", { name: "IPP URI", exact: true })
		.fill("ipp://printer.example/ipp/print");
	await panel.getByRole("button", { name: "Save printers" }).click();
	await expect(page.getByText("The printers are saved.")).toBeVisible();
	await expectAccessible();

	// The administrator may print on the new printer, so the link shows.
	await gotoHydrated("/");
	// The link is in the bar and once more in the "More" menu; the bar's one is visible.
	await expect(page.locator(`a[href="${JOBS}"]`).first()).toBeVisible();

	// The page of the print jobs: its part of the accessibility sweep, in both languages.
	await gotoHydrated(JOBS);
	for (const [locale, title] of [
		["de", "Druckaufträge"],
		["en", "Print jobs"],
	] as const) {
		const footer = page.getByRole("contentinfo");
		await footer.getByRole("combobox").selectOption(locale);
		await footer.locator("form button").click();
		await expect(
			page.getByRole("heading", { level: 1, name: title }),
		).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
		await sweep(page);
	}

	// Removing the printer takes the link away again.
	await gotoHydrated("/admin/plugins");
	await panel
		.getByRole("region", { name, exact: true })
		.getByRole("button", { name: "Remove", exact: true })
		.click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Remove printer" })
		.click();
	await panel.getByRole("button", { name: "Save printers" }).click();
	await expect(page.getByText("The printers are saved.")).toBeVisible();
	await gotoHydrated("/");
	await expect(page.locator(`a[href="${JOBS}"]`)).toHaveCount(0);
});
