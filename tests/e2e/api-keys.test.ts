import { randomUUID } from "node:crypto";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * System API keys (`/admin/api-keys`): an admin creates a key, sees its secret once, and revokes it
 * after confirming. A signed-in member is refused the page.
 */

/** Signs in a new user with `groups`; the name gets a suffix so other tests never pick the same user. */
async function signInWithGroups(
	page: Parameters<typeof signInAs>[0],
	name: string,
	groups: string[],
) {
	const email = `${name.toLowerCase()}-${randomUUID()}@example.org`;
	await upsertMockUser({
		name: `${name} ${randomUUID().slice(0, 8)}`,
		email,
		groups,
	});
	await signInAs(page, email);
}

test("an admin creates a key, sees its secret once, and revokes it after confirming", async ({
	page,
	expectAccessible,
}) => {
	await signInWithGroups(page, "Ada Keys", ["admin"]);
	await page.goto("/admin/api-keys");
	await expect(
		page.getByRole("heading", { level: 1, name: "API keys" }),
	).toBeVisible();

	const name = `Bridge ${randomUUID().slice(0, 6)}`;
	await page.getByRole("textbox", { name: /^Name/ }).fill(name);
	await page
		.getByRole("checkbox", { name: "Read protocols (public version)" })
		.check();
	await page
		.getByRole("combobox", { name: /^Expires/ })
		.selectOption({ label: "In 30 days" });
	await page.getByRole("button", { name: "Create key" }).click();

	// The secret is shown in the result, with its prefix; the list shows the key without it.
	const alert = page
		.getByRole("status")
		.filter({ hasText: "copy the secret now" });
	await expect(alert).toContainText("tbk_");
	const secret = (await alert.locator("code").textContent()) ?? "";
	expect(secret.startsWith("tbk_")).toBe(true);
	const row = page.getByRole("row").filter({ hasText: name });
	await expect(row).toContainText("Active");
	// The list shows only the first characters of the secret, never all of it.
	await expect(row).not.toContainText(secret);

	await expectAccessible();

	// Revoking asks first: Cancel keeps the key active.
	await row.getByRole("button", { name: "Revoke" }).click();
	const dialog = page.getByRole("dialog", { name: "Revoke this key?" });
	await expect(dialog).toBeVisible();
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toBeHidden();
	await expect(row).toContainText("Active");

	await row.getByRole("button", { name: "Revoke" }).click();
	await dialog.getByRole("button", { name: "Revoke", exact: true }).click();
	await expect(row).toContainText("Revoked");
	await expect(row.getByRole("button", { name: "Revoke" })).toHaveCount(0);
});

test("a signed-in member is refused the API keys page", async ({ page }) => {
	await signInWithGroups(page, "Max Member", ["member"]);
	const response = await page.goto("/admin/api-keys");
	expect(response?.status()).toBe(403);
});
