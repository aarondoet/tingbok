import { randomUUID } from "node:crypto";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * Webhooks (`/admin/webhooks`): an admin adds an endpoint, sees its secret once, and deletes it after
 * confirming. A signed-in member is refused the page. The address is a public literal, so the test
 * needs no DNS.
 */

async function signInWithGroups(
	page: Parameters<typeof signInAs>[0],
	name: string,
	groups: string[],
) {
	const email = `${name.toLowerCase().replace(/ /g, "-")}-${randomUUID()}@example.org`;
	await upsertMockUser({
		name: `${name} ${randomUUID().slice(0, 8)}`,
		email,
		groups,
	});
	await signInAs(page, email);
}

test("an admin adds an endpoint, sees its secret once, and deletes it after confirming", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInWithGroups(page, "Wendy Webhooks", ["admin"]);
	await gotoHydrated("/admin/webhooks");
	await expect(
		page.getByRole("heading", { level: 1, name: "Webhooks" }),
	).toBeVisible();

	const address = `https://93.184.216.34/${randomUUID().slice(0, 8)}`;
	await page.getByRole("textbox", { name: /^HTTPS address/ }).fill(address);
	await page.getByRole("checkbox", { name: "protocol.created" }).check();
	// A new endpoint starts on: the switch is ticked before anyone touches it.
	await expect(
		page.getByRole("checkbox", { name: "Send events to this endpoint" }),
	).toBeChecked();
	await page.getByRole("button", { name: "Add endpoint" }).click();

	// The secret is shown in the result, once; the list shows the endpoint without it.
	const added = page
		.getByRole("status")
		.filter({ hasText: "Copy the secret now" });
	await expect(added).toContainText("whsec_");
	const secret = (await added.locator("code").textContent()) ?? "";
	expect(secret.startsWith("whsec_")).toBe(true);
	const row = page.getByRole("row").filter({ hasText: address });
	await expect(row).toContainText("On");
	await expect(row).not.toContainText(secret);

	await expectAccessible();

	// Deleting asks first: Cancel keeps the endpoint.
	await row.getByRole("button", { name: "Delete", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "Delete this endpoint?" });
	await expect(dialog).toBeVisible();
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toBeHidden();
	await expect(row).toBeVisible();

	await row.getByRole("button", { name: "Delete", exact: true }).click();
	await dialog.getByRole("button", { name: "Delete endpoint" }).click();
	await expect(row).toHaveCount(0);
});

test("a refused endpoint keeps the switch as the admin left it", async ({
	page,
	gotoHydrated,
}) => {
	await signInWithGroups(page, "Ida Invalid", ["admin"]);
	await gotoHydrated("/admin/webhooks");

	// An address without https is refused; the switch, unticked by the admin, must stay unticked.
	await page
		.getByRole("textbox", { name: /^HTTPS address/ })
		.fill(`http://93.184.216.34/${randomUUID().slice(0, 8)}`);
	await page.getByRole("checkbox", { name: "protocol.created" }).check();
	const enabled = page.getByRole("checkbox", {
		name: "Send events to this endpoint",
	});
	await enabled.uncheck();
	await page.getByRole("button", { name: "Add endpoint" }).click();

	await expect(
		page.getByText("The address must start with https://."),
	).toBeVisible();
	await expect(enabled).not.toBeChecked();
});

test("a signed-in member is refused the webhooks page", async ({ page }) => {
	await signInWithGroups(page, "Mo Member", ["member"]);
	const response = await page.goto("/admin/webhooks");
	expect(response?.status()).toBe(403);
});
