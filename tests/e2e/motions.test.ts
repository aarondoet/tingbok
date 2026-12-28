import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { compileAgain } from "./author.ts";
import { draftProtocol, signInAdmin } from "./draft.ts";
import { expect, test } from "./test.ts";

/*
 * The journeys of `builtin:motions`: a vote category is defined and made a meeting type's default, a motion
 * block is written into a draft and compiled, the proposed outcome is applied, and the motion shows in "All
 * motions", on its own page and, once published, with a stored decision sheet.
 */

const TEXT = [
	"",
	"",
	"## New business",
	"",
	"```motion",
	"---",
	"votes: 5/1/2",
	"---",
	"We buy a new shed.",
	"```",
	"",
].join("\n");

/** Writes the text at the end of the protocol's source in one edit, so that no key handler changes it. */
async function writeText(page: Page): Promise<void> {
	const source = page.getByRole("textbox", {
		name: /Protocol source text|Quelltext/,
	});
	await source.click();
	await source.press("Control+End");
	await page.keyboard.insertText(TEXT);
	await expect(source).toContainText("We buy a new shed.");
	await expect(
		page.getByText("Connected. All changes are saved."),
	).toBeVisible();
}

/** Adds a simple-majority category on the plugin admin page and returns its name. */
async function addCategory(
	page: Page,
	gotoHydrated: (url: string) => Promise<void>,
): Promise<string> {
	const suffix = randomUUID().slice(0, 8);
	const name = `Majority ${suffix}`;
	await gotoHydrated("/admin/plugins");
	const categories = page.getByRole("region", { name: "Vote categories" });
	await categories.getByRole("button", { name: "Add category" }).click();
	const entry = categories
		.getByRole("group", { name: /^Category \d+$/ })
		.last();
	await entry.getByRole("textbox", { name: "Name" }).fill(name);
	await entry.getByRole("textbox", { name: "Key" }).fill(`majority-${suffix}`);
	await categories.getByRole("button", { name: "Save categories" }).click();
	await expect(categories.getByText("Saved.")).toBeVisible();
	return name;
}

test("a motion gets its outcome, is listed, has a page of its own and a stored sheet", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	// A long journey that also waits for the compile and publish jobs.
	test.setTimeout(120_000);
	await signInAdmin(page, "Mona Motions");
	const category = await addCategory(page, gotoHydrated);
	await expectAccessible();

	const path = await draftProtocol(page);
	const typeName = `Board ${path.split("/").pop()!.slice(1, 9)}`;

	// The category becomes the default of the meeting type.
	await gotoHydrated("/meeting-types");
	await page.getByRole("link", { name: typeName }).click();
	const settings = page.getByRole("group", { name: "Motions", exact: true });
	await settings
		.getByRole("combobox", { name: "Default category" })
		.selectOption({ label: category });
	// The type's own Save button saves the motion settings too, after the type.
	await settings
		.locator("xpath=ancestor::form[1]")
		.getByRole("button", { name: "Save settings" })
		.click();
	await expect(page.getByText("The settings are saved.")).toBeVisible();
	await expect(settings.getByText("Saved.")).toBeVisible();
	await expectAccessible();

	await gotoHydrated(path);
	await writeText(page);
	await compileAgain(page);

	// The compile gives the motion its number; the category proposes the outcome.
	const preview = page.getByRole("region", { name: /^Preview/ });
	const card = preview.getByRole("region", { name: /^Motion M-\d+$/ });
	await expect(card).toBeVisible({ timeout: 30_000 });
	await expect(card.getByText("Proposed outcome: Accepted")).toBeVisible();
	await expectAccessible();
	await card.getByRole("button", { name: "Apply" }).click();
	await expect(
		card.locator("span").filter({ hasText: /^Accepted$/ }),
	).toBeVisible();
	await card.getByText("Record vote").click();
	await card
		.getByRole("textbox", { name: "Reason" })
		.fill("More than half were needed.");
	await card.getByRole("button", { name: "Save vote" }).click();
	const reason = "Reason: More than half were needed.";
	await expect(card.getByText(reason)).toBeVisible();
	const number = (await card.getByRole("link").first().innerText()).replace(
		"Motion ",
		"",
	);

	const main = page.getByRole("main");
	await expect(async () => {
		await gotoHydrated("/x/builtin/motions");
		await main
			.getByRole("combobox", { name: "Meeting type" })
			.selectOption({ label: typeName }, { timeout: 2_000 });
		await main.getByRole("button", { name: "Filter" }).click();
		await expect(main.getByRole("link", { name: /^Motion M-/ })).toHaveCount(
			1,
			{ timeout: 2_000 },
		);
	}).toPass({ timeout: 60_000 });
	await expectAccessible();

	await gotoHydrated(path);
	await page.getByRole("button", { name: "Publish…" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Publish protocol" })
		.click();
	await expect(page.getByRole("button", { name: "Publish…" })).toHaveCount(0);

	// The sheet is stored by a job after the publish.
	const sheet = main.getByRole("link", { name: /^Decision sheet of/ });
	await expect(async () => {
		await gotoHydrated(`/x/builtin/motions/${number}`);
		await expect(sheet).toBeVisible({ timeout: 2_000 });
	}).toPass({ timeout: 60_000 });
	await expect(main.getByText(reason)).toBeVisible();
	await expect(
		page.getByRole("heading", { level: 2, name: "Appearances" }),
	).toBeVisible();
	await expectAccessible();
	await page.emulateMedia({ colorScheme: "dark" });
	await expectAccessible();
	const download = page.waitForEvent("download");
	await sheet.click();
	expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
});

for (const { locale, browser, list } of [
	{ locale: "en", browser: "en-GB", list: "All motions" },
	{ locale: "de", browser: "de-DE", list: "Alle Anträge" },
] as const) {
	test.describe(`the motion pages in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`the list and the categories are accessible (${theme})`, async ({
				page,
				gotoHydrated,
				expectAccessible,
			}) => {
				await page.emulateMedia({ colorScheme: theme });
				const email = `motions-${randomUUID().slice(0, 8)}@example.org`;
				await upsertMockUser({
					name: "Mats Motions",
					email,
					groups: ["admin"],
				});
				await signInAs(page, email);
				await gotoHydrated("/x/builtin/motions");
				await expect(
					page.getByRole("heading", { level: 1, name: list, exact: true }),
				).toBeVisible();
				await expectAccessible();
				await gotoHydrated("/admin/plugins");
				await expectAccessible();
			});
		}
	});
}

test(
	"the motion list says that it needs JavaScript",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }, testInfo) => {
		test.skip(testInfo.project.name !== "no-js", "runs in the no-js project");
		await signInAdmin(page, "Nils NoScript");
		await page.goto("/x/builtin/motions");
		await expect(
			page.getByRole("heading", { level: 1, name: "All motions" }),
		).toBeVisible();
		await expect(page.locator("noscript").first()).toBeAttached();
		await expectAccessible();
	},
);
