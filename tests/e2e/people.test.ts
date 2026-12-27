import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { readZip, zipText } from "../helpers/zip.ts";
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

	test("a signed-in user without the manage permission looks people up and changes nothing", async ({
		page,
		gotoHydrated,
		expectAccessible,
	}) => {
		const suffix = randomUUID().slice(0, 8);
		const email = `people-plain-${suffix}@example.org`;
		await upsertMockUser({ name: `Plain Pete ${suffix}`, email });
		await signInAs(page, email);
		// The member is made shortly after the sign-in.
		const own = page
			.getByRole("table", { name: "People" })
			.getByRole("button", { name: new RegExp(`Plain Pete ${suffix}`) });
		await expect(async () => {
			await gotoHydrated("/x/builtin/people");
			await expect(own).toBeVisible({ timeout: 1000 });
		}).toPass({ timeout: 20_000 });
		await own.click();
		const card = page.getByRole("region", { name: /Person P-\d+/ });
		await expect(card.getByText(`Plain Pete ${suffix}`)).toBeVisible();
		await expect(card.getByRole("button")).toHaveCount(0);
		await expect(card.getByText(email)).toHaveCount(0);
		await expect(
			page.getByRole("button", { name: "Create person" }),
		).toHaveCount(0);
		await expectAccessible();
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

	test("exports a person's data in their language", async ({
		page,
		gotoHydrated,
		expectAccessible,
	}, testInfo) => {
		const { suffix, email } = await signInAsAdmin(page);
		const exported = async () => {
			const download = page.waitForEvent("download");
			await page.getByRole("button", { name: "Export data" }).click();
			const file = await download;
			const path = testInfo.outputPath(file.suggestedFilename());
			await file.saveAs(path);
			await expect(page.getByText("was downloaded.")).toBeVisible();
			return readZip(await readFile(path));
		};

		// The member is made shortly after the sign-in.
		const own = page
			.getByRole("table", { name: "People" })
			.getByRole("button", {
				name: new RegExp(`Paula People ${suffix}`),
			});
		await expect(async () => {
			await gotoHydrated("/x/builtin/people");
			await expect(own).toBeVisible({ timeout: 1000 });
		}).toPass({ timeout: 20_000 });
		await own.click();
		const member = await exported();
		await expectAccessible();
		const summary = zipText(member, "summary.md");
		expect(summary).toContain(`# Data about Paula People ${suffix}`);
		expect(summary).toContain("### User account");
		expect(summary).toContain("core:auth.login");
		expect(zipText(member, "data/core/users.json")).toContain(email);
		expect(JSON.parse(zipText(member, "data/core/sessions.json"))).toHaveLength(
			1,
		);

		const name = `Greta Gast ${suffix}`;
		await page
			.getByRole("region", { name: "Add person" })
			.getByRole("textbox")
			.first()
			.fill(name);
		await page.getByRole("button", { name: "Create person" }).click();
		const card = page.getByRole("region", { name: /Person P-\d+/ });
		await expect(card.getByText(name)).toBeVisible();
		await card.getByRole("button", { name: "Edit" }).click();
		await card.getByRole("textbox", { name: "Language" }).fill("de");
		await card.getByRole("button", { name: "Save" }).click();
		// The form closes once the change is stored.
		await expect(card.getByRole("button", { name: "Save" })).toBeHidden();
		expect(zipText(await exported(), "summary.md")).toContain(
			`# Daten über ${name}`,
		);
	});

	test("imports people and memberships from CSV files and exports them", async ({
		page,
		gotoHydrated,
		expectAccessible,
	}) => {
		const { suffix } = await signInAsAdmin(page);
		await gotoHydrated("/x/builtin/people");
		const choose = (name: string, lines: string[], encoding?: "latin1") =>
			page.getByLabel("Choose a CSV file to check").setInputFiles({
				name,
				mimeType: "text/csv",
				buffer: Buffer.from(lines.join("\r\n"), encoding),
			});
		// A list as Excel saves it in German: semicolons and Windows-1252.
		const people = [
			"handle;name;email",
			`ida-${suffix};Ida Jürgens ${suffix};ida-${suffix}@example.org`,
			`;Jon Größe ${suffix};`,
			`;Broken ${suffix};not an address`,
		];
		await choose("people.csv", people, "latin1");
		await expect(
			page.getByText("New: 2. Changed: 0. Skipped: 0. With errors: 1."),
		).toBeVisible();
		await expect(
			page.getByRole("rowheader", { name: `Ida Jürgens ${suffix}` }),
		).toBeVisible();
		await expectAccessible();
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await expect(page.getByText("Imported from people.csv")).toBeVisible();

		await choose("people.csv", people, "latin1");
		await expect(
			page.getByText("New: 0. Changed: 0. Skipped: 2. With errors: 1."),
		).toBeVisible();

		const download = page.waitForEvent("download");
		await page.getByRole("button", { name: "Export people" }).click();
		const file = await download;
		expect(file.suggestedFilename()).toBe("people.csv");
		const chunks: Buffer[] = [];
		for await (const chunk of await file.createReadStream()) {
			chunks.push(chunk as Buffer);
		}
		expect(Buffer.concat(chunks).toString("utf8")).toContain(
			`Jon Größe ${suffix}`,
		);

		await gotoHydrated("/x/builtin/people/groups");
		await choose("memberships.csv", [
			"group,group_name,handle,role",
			`crew-${suffix},Crew ${suffix},ida-${suffix},chair`,
		]);
		await expect(page.getByText(`New groups: @crew-${suffix}`)).toBeVisible();
		await expectAccessible();
		await page.getByRole("button", { name: "Import", exact: true }).click();
		await page.getByRole("button", { name: `Open Crew ${suffix}` }).click();
		await expect(
			page.getByRole("textbox", { name: `Role of Ida Jürgens ${suffix}` }),
		).toHaveValue("chair");
	});
});
