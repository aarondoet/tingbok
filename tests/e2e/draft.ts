import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect } from "./test.ts";
import { addAuthor } from "./author.ts";

/*
 * Helpers for journeys that start from a draft protocol of a new meeting type: an administrator
 * signs in, and the protocol is created, started, given an author and compiled.
 */

export const DATE = "2026-12-24";

export async function signInAdmin(page: Page, name: string) {
	const suffix = randomUUID().slice(0, 8);
	const email = `${name}-${suffix}@example.org`;
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

/** Creates a meeting type and a protocol of it and moves the protocol to `draft`; returns its path. */
export async function draftProtocol(page: Page): Promise<string> {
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
	// Starting is a form that reloads the page, and the editor mounts again with it: type only
	// once the new status is on the page, or keystrokes typed during the reload are lost.
	await expect(
		page.getByText("In progress", { exact: true }).first(),
	).toBeVisible();
	await addAuthor(page);
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
	return path;
}

/**
 * Publishes the draft that is open. The plugins index a compiled protocol in a job after the click, and until then
 * the IDs the compile gave its blocks are unknown and block the publishing, so it is tried again.
 */
export async function publishDraft(page: Page): Promise<void> {
	await expect(async () => {
		await page.reload();
		await expect(page.locator("html")).toHaveAttribute("data-hydrated", "", {
			timeout: 10_000,
		});
		await page
			.getByRole("button", { name: "Publish…" })
			.click({ timeout: 3_000 });
		await page
			.getByRole("dialog")
			.getByRole("button", { name: "Publish protocol" })
			.click({ timeout: 3_000 });
		await expect(
			page.getByText("This protocol is published and cannot be edited."),
		).toBeVisible({ timeout: 10_000 });
	}).toPass({ timeout: 150_000 });
}
