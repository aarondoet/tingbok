import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The attendance journeys of `builtin:attendance`: an editor records a guest in the protocol's sidebar,
 * and the statistics page of the meeting type counts that protocol once its attendance is rebuilt. The
 * panel and the page are client components, so the journeys use `gotoHydrated`.
 */

const DATE = "2026-12-24";

/** Signs `page` in as an administrator of its own. */
async function signInAdmin(page: Page, name: string) {
	const suffix = randomUUID().slice(0, 8);
	const email = `${name}-${suffix}@example.org`;
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

/** Creates a meeting type through its plain form; returns its id and its short name. */
async function createType(page: Page, suffix: string) {
	const shortName = `a${suffix}`;
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Council ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const id = new URL(page.url()).pathname.split("/").pop() ?? "";
	return { id, shortName };
}

test("an editor records a guest in the protocol's sidebar, and the statistics count the protocol", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Ada Attendance");
	const suffix = randomUUID().slice(0, 8);
	const { id, shortName } = await createType(page, suffix);
	const slug = `${shortName}-${DATE}`;

	await page.goto("/protocols/new");
	await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
	await page.getByRole("textbox", { name: "Date" }).fill(DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	await expect(page).toHaveURL(new RegExp(`/protocols/${slug}$`));

	// The sidebar is a labelled landmark beside the text, with the attendance panel in it.
	await gotoHydrated(`/protocols/${slug}`);
	const details = page.getByRole("complementary", { name: "Protocol details" });
	await expect(
		details.getByRole("heading", { level: 2, name: "Attendance" }),
	).toBeVisible();
	const guest = `Gerda ${suffix}`;
	await details.getByLabel("Guest name").fill(guest);
	await details.getByRole("button", { name: "Add guest" }).click();
	await expect(details.getByText(guest, { exact: true })).toBeVisible();
	await expectAccessible();

	// The statistics count the protocol once its attendance is rebuilt after indexing.
	await gotoHydrated("/x/builtin/attendance/statistics");
	await expect(
		page.getByRole("heading", { level: 1, name: "Attendance statistics" }),
	).toBeVisible();
	const select = page.getByRole("combobox", { name: "Meeting type" });
	await expect(select.locator(`option[value="${id}"]`)).toHaveCount(1);
	await select.selectOption(id);
	await expect(async () => {
		await page.getByRole("button", { name: "Show statistics" }).click();
		await expect(
			page.getByText("Protocols with attendance recorded: 1"),
		).toBeVisible({ timeout: 1000 });
	}).toPass({ timeout: 30_000 });
	await expect(page.getByRole("cell", { name: guest })).toBeVisible();
	await expectAccessible();
});

test.describe("the statistics page in German", () => {
	test.use({ locale: "de-DE" });

	test("opens with its German heading and is accessible", async ({
		page,
		gotoHydrated,
		expectAccessible,
	}) => {
		await signInAdmin(page, "Dora Anwesenheit");
		await gotoHydrated("/x/builtin/attendance/statistics");
		await expect(
			page.getByRole("heading", { level: 1, name: "Anwesenheitsstatistik" }),
		).toBeVisible();
		await expect(
			page.getByRole("combobox", { name: "Sitzungsart" }),
		).toBeVisible();
		await expectAccessible();
	});
});
