import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { loginAs } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The history of a protocol: an editor writes text, names a version, writes more, restores the named
 * version and finds the history intact with a new version. A reader with internal access sees the
 * history and the diff but has no restore button; a reader without internal access is refused. Reading
 * the history needs no JavaScript.
 */
const source = (page: Page) =>
	page.getByRole("textbox", { name: /Protocol source text|Quelltext/ });

/** The text of the current version, read from the history page once it contains `text`. */
async function currentText(page: Page, slug: string, text: string) {
	await expect
		.poll(
			async () => {
				await page.goto(`/protocols/${slug}/history?version=current`);
				return (await page.locator("pre").textContent()) ?? "";
			},
			{ timeout: 15_000 },
		)
		.toContain(text);
}

test("an editor restores a named version and the history stays intact", async ({
	page,
	browser,
	request,
	loginAs: login,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(90_000);
	const suffix = randomUUID().slice(0, 8);
	const editors = `editors-${suffix}`;
	const readers = `readers-${suffix}`;
	const created = await request.get(
		`http://127.0.0.1:4173/test/editor-protocol?group=${editors}&reader=${readers}`,
	);
	const { id, slug } = (await created.json()) as { id: string; slug: string };

	await login({
		name: "Edda",
		email: `edda-${suffix}@example.test`,
		groups: [editors],
	});
	await gotoHydrated(`/test/editor?protocol=${id}&name=Edda`);
	await source(page).click();
	await page.keyboard.type("First line");
	// A second tab reads what the server holds, so the editor stays open until its text is saved.
	const viewer = await page.context().newPage();
	await currentText(viewer, slug, "First line");

	// Name the version through the plain form.
	await page.goto(`/protocols/${slug}/history`);
	await page
		.getByRole("textbox", { name: /Name/ })
		.fill("Before the second line");
	await page.getByRole("button", { name: "Save named version" }).click();
	await expect(page.getByText("The named version was saved.")).toBeVisible();
	await expect(
		page.getByText("Before the second line", { exact: true }),
	).toBeVisible();

	await gotoHydrated(`/test/editor?protocol=${id}&name=Edda`);
	await source(page).click();
	await page.keyboard.press("Control+End");
	await page.keyboard.type("\nSecond line");
	await currentText(viewer, slug, "Second line");

	// The diff against the named version shows the added line.
	await page.goto(`/protocols/${slug}/history`);
	await page
		.getByRole("link", { name: "Compare with current text" })
		.first()
		.click();
	await expect(page.locator("ins")).toContainText("Second line");
	await expectAccessible();

	// Restoring asks first, and then makes the text equal the named version.
	await gotoHydrated(`/protocols/${slug}/history`);
	const versionsBefore = await page
		.getByRole("listitem")
		.filter({ hasText: "View" })
		.count();
	await page.getByRole("button", { name: "Restore" }).first().click();
	await page.getByRole("button", { name: "Restore version" }).click();
	await expect(page.getByText("The version was restored.")).toBeVisible();
	await currentText(viewer, slug, "First line");
	await expect(viewer.locator("pre")).not.toContainText("Second line");

	// The history is intact: the named version is still there, and a new version was added.
	await page.goto(`/protocols/${slug}/history`);
	await expect(
		page.getByText("Before the second line", { exact: true }),
	).toBeVisible();
	await expect(page.getByText("Written by a restore")).toBeVisible();
	expect(
		await page.getByRole("listitem").filter({ hasText: "View" }).count(),
	).toBeGreaterThan(versionsBefore);

	// A reader with internal access reads the history but cannot restore.
	const other = await browser.newContext();
	{
		const reader = await other.newPage();
		await loginAs(reader, {
			name: "Rita",
			email: `rita-${suffix}@example.test`,
			groups: [readers],
		});
		await reader.goto(`/protocols/${slug}/history`);
		await expect(
			reader.getByText("Before the second line", { exact: true }),
		).toBeVisible();
		await expect(reader.getByRole("button", { name: "Restore" })).toHaveCount(
			0,
		);

		// A reader without internal access is refused the history.
		const outsider = await (await browser.newContext()).newPage();
		await loginAs(outsider, {
			name: "Olga",
			email: `olga-${suffix}@example.test`,
			groups: [`nobody-${suffix}`],
		});
		const refused = await outsider.goto(`/protocols/${slug}/history`);
		expect(refused?.status()).toBe(403);
	}
});

test(
	"the history is read, named and compared without JavaScript",
	{ tag: ["@no-js"] },
	async ({ page, request, loginAs: login, expectAccessible }) => {
		const suffix = randomUUID().slice(0, 8);
		const group = `editors-${suffix}`;
		const created = await request.get(
			`http://127.0.0.1:4173/test/editor-protocol?group=${group}`,
		);
		const { slug } = (await created.json()) as { slug: string };
		await login({
			name: "Nora",
			email: `nora-${suffix}@example.test`,
			groups: [group],
		});

		await page.goto(`/protocols/${slug}/history`);
		await expect(page.getByText(/No version has been saved yet/)).toBeVisible();
		await page.getByRole("textbox", { name: /Name/ }).fill("Plain version");
		await page.getByRole("button", { name: "Save named version" }).click();
		await expect(page.getByText("The named version was saved.")).toBeVisible();
		await expect(
			page.getByText("Plain version", { exact: true }).first(),
		).toBeVisible();

		// The comparison is a GET form: the same versions compared with the current text show no change.
		await page.getByRole("button", { name: "Compare" }).click();
		await expect(page).toHaveURL(/from=.*&to=current/);
		await expect(
			page.getByText("The two versions have the same text."),
		).toBeVisible();
		await page.getByRole("link", { name: "View", exact: true }).last().click();
		await expect(
			page.getByRole("heading", { level: 2, name: "Plain version" }),
		).toBeVisible();
		await expectAccessible();
	},
);
