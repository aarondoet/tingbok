import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { readZip, zipText } from "../helpers/zip.ts";
import { expect, test } from "./test.ts";

/*
 * The data export (`/admin/export`): an admin requests an export, waits for the job, and downloads the file
 * once, also without JavaScript. A signed-in member is refused the page.
 */

async function signInWithGroups(
	page: Parameters<typeof signInAs>[0],
	name: string,
	groups: string[],
): Promise<string> {
	const email = `${name.toLowerCase().replace(/ /g, "-")}-${randomUUID()}@example.org`;
	const unique = `${name} ${randomUUID().slice(0, 8)}`;
	await upsertMockUser({ name: unique, email, groups });
	await signInAs(page, email);
	return unique;
}

test("an admin creates an export and downloads it once @no-js", async ({
	page,
	expectAccessible,
}, testInfo) => {
	test.setTimeout(90_000);
	const name = await signInWithGroups(page, "Edda Export", ["admin"]);
	// Only this test's own export: another browser project may run the same journey beside it.
	const row = page.getByRole("row").filter({ hasText: name });
	const download = row.getByRole("button", { name: "Download" });
	await expect(async () => {
		await page.goto("/admin/export");
		if ((await row.count()) === 0) {
			await page.getByRole("button", { name: "Create export" }).click();
			await expect(page.getByRole("status").first()).toContainText(
				/The export was requested|already waiting or running/,
			);
			await page.goto("/admin/export");
		}
		await expect(download).toBeVisible({ timeout: 500 });
	}).toPass({ timeout: 60_000 });
	await expect(
		page.getByRole("heading", { level: 1, name: "Data export" }),
	).toBeVisible();
	await expectAccessible();

	const [file] = await Promise.all([
		page.waitForEvent("download"),
		download.click(),
	]);
	expect(file.suggestedFilename()).toMatch(/^tingbok-export-.+\.zip$/);
	const zip = testInfo.outputPath("export.zip");
	await file.saveAs(zip);
	const files = await readZip(await readFile(zip));
	const manifest = JSON.parse(zipText(files, "manifest.json")) as {
		format: string;
		datasets: { key: string }[];
	};
	expect(manifest.format).toBe("tingbok-instance");
	expect(manifest.datasets.map((entry) => entry.key)).toEqual(
		expect.arrayContaining([
			"core/protocols",
			"builtin:people/people",
			"builtin:meetings/approvals",
		]),
	);

	await page.goto("/admin/export");
	await expect(row).toContainText("Downloaded");
	await expect(download).toHaveCount(0);
});

test("a member is refused the data export", async ({ page }) => {
	await signInWithGroups(page, "Rita Refused", ["member"]);
	const response = await page.goto("/admin/export");
	expect(response?.status()).toBe(403);
});
