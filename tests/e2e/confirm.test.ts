import { expect, test } from "./test.ts";

test(
	"a critical action asks first with JavaScript",
	{ tag: ["@smoke"] },
	async ({ page, gotoHydrated, expectAccessible }) => {
		await gotoHydrated("/test/confirm");
		const action = page.getByRole("button", { name: "Delete protocol" });
		await action.click();
		const dialog = page.getByRole("dialog", {
			name: "Delete the protocol “Budget”?",
		});
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
		await expectAccessible();
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(page.locator("output")).toHaveCount(0);
		await action.click();
		await dialog.getByRole("button", { name: "Delete protocol" }).click();
		await expect(page.locator("output")).toHaveText("Budget");
		await expect(dialog).toBeHidden();
	},
);

test.describe("without JavaScript", () => {
	test.use({ javaScriptEnabled: false });

	test(
		"a critical action is sent without a confirmation",
		{ tag: ["@no-js"] },
		async ({ page }) => {
			await page.goto("/test/confirm");
			await page.getByRole("button", { name: "Delete protocol" }).click();
			await expect(page.locator("output")).toHaveText("Budget");
		},
	);
});
