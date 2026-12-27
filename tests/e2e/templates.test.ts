import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { readPdf } from "../helpers/pdf.ts";
import { expect, test } from "./test.ts";

/*
 * The PDF template admin: an administrator creates a template, edits it with a live preview, selects it
 * for a meeting type, and the PDF of a protocol of that type reflects it. Saving and selecting are plain
 * forms, so the journey also passes without JavaScript; only the live preview needs it.
 */

const DATE = "2026-12-24";

async function signInAdmin(page: Page, name: string) {
	const suffix = randomUUID().slice(0, 8);
	const email = `${name}-${suffix}@example.org`;
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

test("the live preview follows the text, and the editor is accessible", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Tilda Templates");
	const name = `Preview ${randomUUID().slice(0, 8)}`;
	await gotoHydrated("/admin/templates");
	await page.getByRole("textbox", { name: "Name", exact: false }).fill(name);
	await page.getByRole("button", { name: "Create template" }).click();
	await expect(page).toHaveURL(/\/admin\/templates\/[0-9a-f-]{36}$/);
	await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");

	await page
		.getByRole("textbox", { name: /^Page \(Liquid/ })
		.fill("<p>LIVE-PREVIEW-MARKER {{ protocol.title }}</p>");
	const frame = page.frameLocator(
		"iframe[title='Preview of a sample protocol']",
	);
	await expect(
		frame.getByText("LIVE-PREVIEW-MARKER Sample 2026-01-15"),
	).toBeVisible();

	await page.getByRole("textbox", { name: /^Header/ }).fill("{% if %}");
	await expect(page.locator("main").getByRole("alert")).toBeVisible();
	await expectAccessible();
});

test(
	"a name another template has is refused at its field, and what was typed stays",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		await signInAdmin(page, "Tara Templates");
		const suffix = randomUUID().slice(0, 8);
		const name = page.getByRole("textbox", {
			name: "Name (required)",
			exact: true,
		});
		const taken = page.getByText("Another template already has this name.");
		const create = async (value: string) => {
			await page.goto("/admin/templates");
			await name.fill(value);
			await page.getByRole("button", { name: "Create template" }).click();
		};
		await create(`First ${suffix}`);
		await expect(page).toHaveURL(/\/admin\/templates\/[0-9a-f-]{36}$/);

		await create(`First ${suffix}`);
		await expect(taken).toBeVisible();
		await expect(name).toHaveValue(`First ${suffix}`);
		await expectAccessible();

		// The same in the editor of another template, whose texts stay as they were typed.
		await create(`Second ${suffix}`);
		await expect(page).toHaveURL(/\/admin\/templates\/[0-9a-f-]{36}$/);
		const header = page.getByRole("textbox", { name: /^Header/ });
		await name.fill(`First ${suffix}`);
		await header.fill("Typed header");
		await page.getByRole("button", { name: "Save as new version" }).click();
		await expect(taken).toBeVisible();
		await expect(name).toHaveValue(`First ${suffix}`);
		await expect(header).toHaveValue("Typed header");
	},
);

test(
	"a template is edited, selected for a type, and the type's PDF uses it",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		await signInAdmin(page, "Tessa Templates");
		const suffix = randomUUID().slice(0, 8);
		const template = `Letterhead ${suffix}`;

		await page.goto("/admin/templates");
		await page.getByRole("textbox", { name: "Name" }).fill(template);
		await page.getByRole("button", { name: "Create template" }).click();
		await expect(page).toHaveURL(/\/admin\/templates\/[0-9a-f-]{36}$/);
		await page
			.getByRole("textbox", { name: /^Page \(Liquid/ })
			.fill("<p>CUSTOM-PDF-MARKER {{ protocol.title }}</p>");
		await page.getByRole("button", { name: "Save as new version" }).click();
		await expect(page.getByText(/saved as a new version/)).toBeVisible();

		// A broken template is refused with a problem at its field, and nothing is saved.
		await page.getByRole("textbox", { name: /^Footer/ }).fill("{% if %}");
		await page.getByRole("button", { name: "Save as new version" }).click();
		await expect(page.getByText(/The template has an error/)).toBeVisible();

		// A type chooses it; a protocol of the type downloads a PDF with the template's text.
		const shortName = `t${suffix}`;
		await page.goto("/meeting-types/new");
		await page
			.getByRole("textbox", { name: "Name (required)", exact: true })
			.fill(`Board ${suffix}`);
		await page
			.getByRole("textbox", { name: "Short name (required)", exact: true })
			.fill(shortName);
		await page.getByRole("button", { name: "Create meeting type" }).click();
		await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
		const typeId = new URL(page.url()).pathname.split("/").pop()!;
		await page.getByRole("combobox", { name: "PDF template" }).selectOption({
			label: template,
		});
		await page
			.getByRole("button", { name: "Save settings", exact: true })
			.click();

		await page.goto("/protocols/new");
		await page
			.getByRole("combobox", { name: "Meeting type" })
			.selectOption(typeId);
		await page.getByRole("textbox", { name: "Date" }).fill(DATE);
		await page.getByRole("button", { name: "Create protocol" }).click();
		const link = page.getByRole("link", { name: "Download PDF" });
		const response = await page.request.get((await link.getAttribute("href"))!);
		expect(response.status()).toBe(200);
		const { text } = await readPdf(await response.body());
		expect(text).toContain(`CUSTOM-PDF-MARKER Board ${suffix} ${DATE}`);
	},
);
