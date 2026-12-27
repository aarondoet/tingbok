import { randomUUID } from "node:crypto";
import { expect, test } from "./test.ts";

/*
 * The preview pane and the layout switcher on the test-only editor page (SPEC 7.1, 7.4). A signed-in member
 * of a group with editorial access types a heading and an internal part. The preview renders the text; the
 * layout is stored for the user and survives a reload; View as public hides the internal part.
 */
const ORIGIN = "http://127.0.0.1:4173";

const source = (page: import("@playwright/test").Page) =>
	page.getByRole("textbox", { name: /Protocol source text|Quelltext/ });

const preview = (page: import("@playwright/test").Page) =>
	page.getByRole("region", { name: /^(Preview|Vorschau)/ });

test("the preview renders the text, the layout persists, and View as public hides internal parts", async ({
	page,
	request,
	loginAs,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `preview-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`${ORIGIN}/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };

	await loginAs({
		name: "Pia",
		email: `pia-${randomUUID().slice(0, 8)}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`${ORIGIN}/test/editor?protocol=${id}&name=Pia`);

	// The default layout is source with preview.
	const layout = page.getByRole("combobox", { name: "Layout", exact: true });
	await expect(layout).toHaveValue("source-preview");
	await expect(preview(page)).toBeVisible();

	await source(page).click();
	await page.keyboard.type(
		"## Budget\n\nA public line\n\n## Secret {internal}\n\nTOP-SECRET-LINE\n",
	);
	await expect(
		preview(page).getByRole("heading", { name: /Budget/ }),
	).toBeVisible();
	await expect(preview(page)).toContainText("A public line");
	await expect(preview(page)).toContainText("TOP-SECRET-LINE");

	// View as public shows what a reader sees: the internal part is a placeholder.
	await page.getByRole("button", { name: "View as public" }).click();
	await expect(
		page.getByRole("button", { name: "View as public" }),
	).toHaveAttribute("aria-pressed", "true");
	await expect(preview(page)).not.toContainText("TOP-SECRET-LINE");
	await page.getByRole("button", { name: "View as public" }).click();

	// The layout is stored for the user and survives a reload.
	const saved = page.waitForResponse((response) =>
		response.url().endsWith("/setProtocolLayout"),
	);
	await layout.selectOption("all");
	await expect(
		page.getByRole("textbox", {
			name: /Protocol text, visual view|Protokolltext, visuelle Ansicht/,
		}),
	).toBeVisible();
	// A reload before the answer cancels the request that stores the choice.
	await saved;
	await page.reload();
	await expect(
		page.getByRole("combobox", { name: "Layout", exact: true }),
	).toHaveValue("all");

	await expectAccessible();
});
