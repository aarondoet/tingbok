import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { test } from "./test.ts";

/*
 * The People and Groups admin pages of `builtin:people`, which the global setup enables for the whole
 * run. The pages need JavaScript (they are an admin console), so the journeys use `gotoHydrated`.
 */

async function signInAsAdmin(page: Parameters<typeof signInAs>[0]) {
	const suffix = randomUUID().slice(0, 8);
	const email = `people-${suffix}@example.org`;
	await upsertMockUser({
		name: `Paula People ${suffix}`,
		email,
		groups: ["admin"],
	});
	await signInAs(page, email);
	return { suffix, email };
}

for (const { locale, browser, title, add, create } of [
	{
		locale: "en",
		browser: "en-GB",
		title: "People",
		add: "Add person",
		create: "Create person",
	},
	{
		locale: "de",
		browser: "de-DE",
		title: "Personen",
		add: "Person hinzufügen",
		create: "Person anlegen",
	},
] as const) {
	test.describe(`the people page in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`lists the signed-in account as a member and is accessible (${theme})`, async ({
				page,
				gotoHydrated,
				expectAccessible,
			}) => {
				await page.emulateMedia({ colorScheme: theme });
				const { suffix } = await signInAsAdmin(page);
				await gotoHydrated("/x/builtin/people");
				await expect(
					page.getByRole("heading", { level: 1, name: title }),
				).toBeVisible();
				// The member is made when the sign-in's event is delivered, shortly after the sign-in.
				await expect(async () => {
					await page.reload();
					await expect(
						page.getByRole("button", {
							name: new RegExp(`Paula People ${suffix}`),
						}),
					).toBeVisible({ timeout: 1000 });
				}).toPass({ timeout: 20_000 });
				await expect(
					page.getByRole("heading", { level: 2, name: add }),
				).toBeVisible();
				await expectAccessible();
			});
		}

		test("adds a guest and finds it again", async ({ page, gotoHydrated }) => {
			const { suffix } = await signInAsAdmin(page);
			await gotoHydrated("/x/builtin/people");
			const name = `Gerda Guest ${suffix}`;
			await page
				.getByRole("region", { name: add })
				.getByRole("textbox")
				.first()
				.fill(name);
			await page.getByRole("button", { name: create }).click();
			await expect(
				page.getByRole("heading", { level: 2, name: /P-\d+/ }),
			).toBeVisible();
			await expect(page.getByText(name).first()).toBeVisible();
		});
	});
}

test.describe("the people pages", () => {
	test("archive a guest only after a confirmation", async ({
		page,
		gotoHydrated,
	}) => {
		const { suffix } = await signInAsAdmin(page);
		await gotoHydrated("/x/builtin/people");
		const name = `Arno Archive ${suffix}`;
		await page
			.getByRole("region", { name: "Add person" })
			.getByRole("textbox")
			.first()
			.fill(name);
		await page.getByRole("button", { name: "Create person" }).click();
		await page.getByRole("button", { name: "Archive", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: `Archive ${name}?` });
		await expect(dialog).toBeVisible();
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByRole("button", { name: "Restore" })).toHaveCount(0);
		await page.getByRole("button", { name: "Archive", exact: true }).click();
		await dialog.getByRole("button", { name: "Archive" }).click();
		await expect(page.getByRole("button", { name: "Restore" })).toBeVisible();
	});

	test("a signed-in user without the manage permission cannot use the admin pages", async ({
		page,
		gotoHydrated,
	}) => {
		const email = `people-plain-${randomUUID().slice(0, 8)}@example.org`;
		await upsertMockUser({ name: "Plain Pete", email });
		await signInAs(page, email);
		await gotoHydrated("/x/builtin/people");
		await expect(
			page.getByText("You need the permission to manage people", {
				exact: false,
			}),
		).toBeVisible();
	});

	test("the groups page creates a group", async ({
		page,
		gotoHydrated,
		expectAccessible,
	}) => {
		await signInAsAdmin(page);
		await gotoHydrated("/x/builtin/people/groups");
		const handle = `team-${randomUUID().slice(0, 8)}`;
		const form = page.getByRole("region", { name: "Add group" });
		await form.getByRole("textbox", { name: /Handle/ }).fill(handle);
		await form.getByRole("textbox", { name: /Display name/ }).fill("The Team");
		await form.getByRole("button", { name: "Add group" }).click();
		await expect(
			page.getByRole("heading", { level: 2, name: "The Team" }),
		).toBeVisible();
		await expectAccessible();
	});
});
