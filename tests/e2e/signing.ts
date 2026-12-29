import type { Page } from "@playwright/test";
import { addAuthor, startMeeting } from "./author.ts";
import { DATE } from "./draft.ts";
import { expect } from "./test.ts";

/* Steps for the journeys of a plugin that has protocols signed by roles. */
export type Go = (url: string) => Promise<void>;

export async function addGroup(
	page: Page,
	go: Go,
	name: string,
	member: string,
) {
	await go("/x/builtin/people/groups");
	const add = page.getByRole("region", { name: "Add group" });
	await add.getByRole("textbox", { name: /^Display name/ }).fill(name);
	await add
		.getByRole("textbox", { name: /^Handle/ })
		.fill(name.toLowerCase().replaceAll(" ", "-"));
	await add.getByRole("button", { name: "Add group" }).click();
	const card = page.getByRole("region", { name });
	await card.getByRole("combobox", { name: "Add members" }).fill(member);
	await page.getByRole("option", { name: member }).click();
	await card.getByRole("button", { name: "Save members" }).click();
	await expect(
		card.getByRole("textbox", { name: `Role of ${member}` }),
	).toBeVisible();
}

/** Signs in again at the provider and signs for a role, from the page of the protocol. */
export async function sign(page: Page, email: string, role: string) {
	const panel = page.getByRole("region", { name: "Signatures" });
	await panel.getByRole("link", { name: "Sign in again" }).click();
	await page.getByRole("button", { name: "Sign in again" }).click();
	await page
		.getByRole("listitem")
		.filter({ hasText: email })
		.getByRole("button")
		.click();
	await expect(page).toHaveURL(/#signatures$/);
	await panel.getByRole("button", { name: `Sign as ${role}` }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: `Sign as ${role}` })
		.click();
	await expect(panel.getByText("You have signed this protocol.")).toBeVisible();
}

/** Waits until people who just signed in are in the directory. */
export async function hasPeople(page: Page, go: Go, names: string[]) {
	await expect(async () => {
		await go("/x/builtin/people");
		for (const name of names) {
			await expect(
				page
					.getByRole("table", { name: "People" })
					.getByRole("button", { name: new RegExp(name) }),
			).toBeVisible({ timeout: 1000 });
		}
	}).toPass({ timeout: 20_000 });
}

/** Creates a meeting type and answers its ID. */
export async function addType(page: Page, name: string, shortName: string) {
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(name);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	return new URL(page.url()).pathname.split("/").pop()!;
}

/** Writes the minutes of a meeting, up to the draft that can be published. */
export async function compileMinutes(page: Page, typeId: string) {
	await page.goto("/protocols/new");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption(typeId);
	await page.getByRole("textbox", { name: "Date" }).fill(DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	await expect(page).toHaveURL(new RegExp(`${DATE}$`));
	await startMeeting(page);
	await addAuthor(page);
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
}
