import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The rules of a meeting type: an administrator adds a rule with the editor, saves it, sees the rule again after a
 * reload, and is told when an offset is not a whole number of minutes.
 */

const unique = (name: string) => `${name}-${randomUUID()}@example.org`;

/** Signs `page` in as an administrator with a name of its own. */
async function signInAdmin(page: Page, name: string) {
	const suffix = randomUUID().slice(0, 8);
	const email = unique(name);
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

test("an administrator adds a rule to a meeting type, saves it and sees it again", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Rita Rules");
	const suffix = randomUUID().slice(0, 8);
	await gotoHydrated("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Rules ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`r${suffix.slice(0, 7)}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const typePath = new URL(page.url()).pathname;

	await gotoHydrated(typePath);
	const rules = page.getByRole("region", { name: "Rules", exact: true });
	await expect(rules).toBeVisible();
	await rules.getByRole("button", { name: "Add a rule" }).click();
	await rules
		.getByRole("combobox", { name: "When it runs (required)", exact: true })
		.selectOption("after-start");
	await rules
		.getByRole("textbox", { name: "Offset in minutes", exact: true })
		.fill("30");
	await rules
		.getByRole("combobox", { name: "Action (required)", exact: true })
		.selectOption("core/lock-agenda");
	await rules.getByRole("button", { name: "Save rules" }).click();
	await expect(rules.getByRole("status")).toHaveText("Rules saved.");
	await expectAccessible();

	// The saved rule comes back with its values.
	await gotoHydrated(typePath);
	const saved = page.getByRole("region", { name: "Rules", exact: true });
	await expect(
		saved.getByRole("combobox", {
			name: "When it runs (required)",
			exact: true,
		}),
	).toHaveValue("after-start");
	await expect(
		saved.getByRole("textbox", { name: "Offset in minutes", exact: true }),
	).toHaveValue("30");
	await expect(
		saved.getByRole("combobox", { name: "Action (required)", exact: true }),
	).toHaveValue("core/lock-agenda");

	// An offset that is not a whole number of minutes is refused, with the problem shown.
	await saved
		.getByRole("textbox", { name: "Offset in minutes", exact: true })
		.fill("soon");
	await saved.getByRole("button", { name: "Save rules" }).click();
	const offset = saved.getByRole("textbox", {
		name: "Offset in minutes",
		exact: true,
	});
	await expect(offset).toHaveAttribute("aria-invalid", "true");
	await expect(
		saved.getByText("The offset is a whole number of minutes, up to 100000.", {
			exact: true,
		}),
	).toBeVisible();
	await expectAccessible();
});
