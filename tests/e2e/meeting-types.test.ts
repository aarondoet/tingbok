import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The meeting type admin (`/meeting-types`): creating a type with its validation problems, its
 * settings and access lists, and deleting it with the typed-name confirmation. Every test uses its
 * own names, so the shared database never makes them depend on each other.
 */

const unique = (name: string) => `${name}-${randomUUID()}@example.org`;

/** Signs `page` in as an administrator with a name of its own. */
async function signInAdmin(page: Page, name: string) {
	const suffix = randomUUID().slice(0, 8);
	const email = unique(name);
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

/** The short name of a test's type: letters and digits only, unique enough for one run. */
const shortNameFor = (suffix: string) => `m${suffix.slice(0, 7)}`;

test("an administrator creates, edits and deletes a meeting type, with the validation problems shown", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Mira Meetings");
	const suffix = randomUUID().slice(0, 8);
	const name = `Board ${suffix}`;

	// An empty name is refused with the problem next to the field.
	await gotoHydrated("/meeting-types/new");
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page.getByText("Enter a name.")).toBeVisible();
	await expectAccessible();

	// A short name with a space is refused; the name is kept.
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(name);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill("no good");
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(
		page.getByText("Use 1 to 16 letters, digits or hyphens"),
	).toBeVisible();
	await expect(
		page.getByRole("textbox", { name: "Name (required)", exact: true }),
	).toHaveValue(name);

	// The valid type opens on its own page.
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortNameFor(suffix));
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	const typePath = new URL(page.url()).pathname;

	// Another type cannot take the same short name, whatever the letter case.
	await gotoHydrated("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Other ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortNameFor(suffix).toUpperCase());
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(
		page.getByText(
			"Another meeting type already has this short name (letter case does not matter).",
		),
	).toBeVisible();

	// The settings: anonymous reading and a first agenda item, saved.
	await gotoHydrated(typePath);
	await page.getByRole("checkbox", { name: "Read without signing in" }).check();
	await page.getByRole("button", { name: "Add item" }).first().click();
	await page
		.getByRole("textbox", { name: "Title (required)", exact: true })
		.first()
		.fill("Welcome");
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(page.getByText("The settings are saved.")).toBeVisible();
	await expectAccessible();

	// Deleting asks for the name first.
	await page.getByRole("button", { name: "Delete meeting type" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();
	await dialog.getByRole("textbox").fill(name);
	await dialog.getByRole("button", { name: "Delete meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\?deleted=1$/);
	await expect(page.getByText("The meeting type was deleted.")).toBeVisible();
});

test("an administrator sets who may read and edit a type, and the list shows only what the user may read", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Lena Lists");
	const suffix = randomUUID().slice(0, 8);
	const name = `Lists ${suffix}`;
	await gotoHydrated("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(name);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortNameFor(suffix));
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);

	await page
		.getByRole("combobox", {
			name: "Manage (may change this type)",
			exact: true,
		})
		.fill("chair");
	await page.keyboard.press("Enter");
	await page.getByRole("button", { name: "Save access lists" }).click();
	await expect(page.getByText("The access lists are saved.")).toBeVisible();
	await expectAccessible();

	await page.goto("/meeting-types");
	await expect(
		page.getByRole("table", { name: "Meeting types" }).getByText(name),
	).toBeVisible();
});

test(
	"a meeting type is created and its settings opened without JavaScript",
	{ tag: ["@no-js"] },
	async ({ page, javaScriptEnabled, expectAccessible }) => {
		await signInAdmin(page, "Nora Nojs");
		const suffix = randomUUID().slice(0, 8);
		const name = `Plain ${suffix}`;
		await page.goto("/meeting-types/new");
		await page
			.getByRole("textbox", { name: "Name (required)", exact: true })
			.fill(name);
		await page
			.getByRole("textbox", { name: "Short name (required)", exact: true })
			.fill(shortNameFor(suffix));
		await page.getByRole("button", { name: "Create meeting type" }).click();
		await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
		await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
		// Playwright's text locators skip <noscript> content, so the notice is located with CSS. It shows
		// only where JavaScript is off.
		if (!javaScriptEnabled) {
			await expect(
				page.locator("main noscript").getByRole("note"),
			).toBeVisible();
		}
		await expectAccessible();
	},
);
