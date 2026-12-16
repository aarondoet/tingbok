import { randomUUID } from "node:crypto";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The attachment picker of the visual editor (SPEC §4.16): the Insert menu's image entry lists the
 * images attached to the protocol, choosing one inserts it as a Markdown image, and an upload inserts
 * the image it stores. The protocol is created through the app, as an editor would.
 */

// The signature of a PNG file, which the attachment service checks.
const PNG = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);
const DATE = "2026-12-24";

test("the picker inserts an attached image, and an upload inserts the image it stores", async ({
	page,
	expectAccessible,
}) => {
	const suffix = randomUUID().slice(0, 8);
	const email = `picker-${suffix}@example.org`;
	await upsertMockUser({ name: `Vera ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);

	const shortName = `v${suffix}`;
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Picker ${suffix}`);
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
	const slug = `${shortName}-${DATE}`;
	await expect(page).toHaveURL(new RegExp(`/protocols/${slug}$`));

	const upload = await page.request.post(`/protocols/${slug}/attachments`, {
		multipart: {
			file: { name: "plan.png", mimeType: "image/png", buffer: PNG },
			access: "public",
		},
		headers: {
			accept: "application/json",
			origin: new URL(page.url()).origin,
		},
	});
	expect(upload.status(), await upload.text()).toBe(201);

	// The visual and the source editor side by side, so the inserted Markdown can be read.
	await page.reload();
	await page
		.getByRole("combobox", { name: "Layout" })
		.selectOption("Visual and source editors");
	const visual = page.getByRole("textbox", {
		name: /Protocol text, visual view/,
	});
	const source = page.getByRole("textbox", {
		name: /Protocol source text|Quelltext/,
	});
	await expect(visual).toBeVisible();

	// The picker lists the attached image; choosing it inserts it.
	await visual.click();
	await page.getByRole("button", { name: "Insert ▾" }).click();
	await page.getByRole("menuitem", { name: "Image…" }).click();
	const dialog = page.getByRole("dialog", { name: "Insert an image" });
	await expect(dialog).toBeVisible();
	await expectAccessible();
	await dialog.getByRole("button", { name: "plan.png" }).click();
	await expect(dialog).toHaveCount(0);
	await expect(source).toContainText("![](plan.png)");

	// An upload stores the image and inserts it.
	await visual.click();
	await page.getByRole("button", { name: "Insert ▾" }).click();
	await page.getByRole("menuitem", { name: "Image…" }).click();
	await page
		.getByRole("dialog", { name: "Insert an image" })
		.locator('input[type="file"]')
		.setInputFiles({ name: "second.png", mimeType: "image/png", buffer: PNG });
	await expect(source).toContainText("![](second.png)");
});
