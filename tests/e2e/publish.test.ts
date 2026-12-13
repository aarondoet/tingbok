import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";
import { addAuthor } from "./author.ts";

/*
 * Publishing: an administrator drives a protocol from planned to published through the pages, the
 * stored PDF is served byte-identical on every download, the published protocol is read-only, and
 * unpublishing returns it to a draft without exports.
 */

const DATE = "2026-12-24";

async function signInAdmin(page: Page, name: string) {
	const suffix = randomUUID().slice(0, 8);
	const email = `${name}-${suffix}@example.org`;
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

/** Creates a meeting type and a protocol of it and moves the protocol to `draft`; returns its path. */
async function draftProtocol(page: Page): Promise<string> {
	const suffix = randomUUID().slice(0, 8);
	const shortName = `u${suffix}`;
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Board ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const id = new URL(page.url()).pathname.split("/").pop() ?? "";
	await page.goto("/protocols/new");
	await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
	await page.getByRole("textbox", { name: "Date" }).fill(DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const path = `/protocols/${shortName}-${DATE}`;
	await expect(page).toHaveURL(new RegExp(`${path}$`));
	await page.getByRole("button", { name: "Start meeting" }).click();
	await addAuthor(page);
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
	return path;
}

test("a draft is published, read-only with a stored PDF, and unpublished again", async ({
	page,
	expectAccessible,
}) => {
	await signInAdmin(page, "Pete Publisher");
	const path = await draftProtocol(page);

	await page.getByRole("button", { name: "Publish…" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByText("Nothing blocks publishing.")).toBeVisible();
	await expectAccessible();
	await dialog.getByRole("button", { name: "Publish protocol" }).click();

	await expect(
		page.getByText("This protocol is published and cannot be edited."),
	).toBeVisible();
	await expect(page.getByRole("button", { name: "Publish…" })).toHaveCount(0);

	// The stored PDF is served, byte for byte the same every time.
	const first = await page.request.get(`${path}/export.pdf`);
	const second = await page.request.get(`${path}/export.pdf`);
	expect(first.status()).toBe(200);
	expect((await first.body()).subarray(0, 4).toString()).toBe("%PDF");
	expect((await first.body()).equals(await second.body())).toBe(true);

	// Unpublishing asks first, then returns to a draft with its editors.
	await page.getByRole("button", { name: "Unpublish" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Unpublish protocol" })
		.click();
	await expect(page.getByRole("button", { name: "Publish…" })).toBeVisible();
	await expect(
		page.getByText("This protocol is published and cannot be edited."),
	).toHaveCount(0);
});
