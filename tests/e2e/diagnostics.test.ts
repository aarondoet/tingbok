import { randomUUID } from "node:crypto";
import { expect, test } from "./test.ts";
import { draftProtocol, signInAdmin } from "./draft.ts";

/*
 * The diagnostics of one editor and of the publish dialog: a warning is ignored from the visual
 * editor and the ignore is taken away again, a quick fix is applied from the visual editor's
 * popover, and the publish checklist lists a blocker and keeps publishing off until the text is
 * fixed. The popovers and the dialog are checked with axe in light and dark.
 */

const source = (page: import("@playwright/test").Page) =>
	page.getByRole("textbox", { name: /Protocol source text|Quelltext/ });

test("the visual editor ignores a warning, shows the ignored chip and takes the ignore away", async ({
	page,
	request,
	loginAs,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `vis-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };
	await loginAs({
		name: "Vera",
		email: `vera-${randomUUID().slice(0, 8)}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`/test/editor?protocol=${id}&name=Vera`);
	await page
		.getByRole("combobox", { name: "Layout", exact: true })
		.selectOption("visual-source");

	await source(page).click();
	await page.keyboard.type("## Item\n\n![](x.png)");
	await expect(source(page)).toContainText("![](x.png)");

	await page.getByRole("button", { name: /^Warning: .*Show details/ }).click();
	const dialog = page.getByRole("dialog", { name: "Problem details" });
	await expect(dialog).toBeVisible();
	await expectAccessible();
	await page.emulateMedia({ colorScheme: "dark" });
	await expectAccessible();
	await page.emulateMedia({ colorScheme: "light" });

	await dialog.getByRole("button", { name: /^Ignore this instance/ }).click();
	await expect(source(page)).toContainText("lint-ignore core/image-alt");
	const chip = page.getByRole("button", { name: /^Ignored: .*Show details/ });
	await expect(chip).toBeVisible();

	await chip.click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: /^Remove ignore/ })
		.click();
	await expect(source(page)).not.toContainText("lint-ignore");
	await expect(
		page.getByRole("button", { name: /^Warning: .*Show details/ }),
	).toBeVisible();
});

test("a quick fix in the visual editor's popover replaces the block name and says what it did", async ({
	page,
	request,
	loginAs,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `fixv-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };
	await loginAs({
		name: "Fred",
		email: `fred-${randomUUID().slice(0, 8)}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`/test/editor?protocol=${id}&name=Fred`);
	await page
		.getByRole("combobox", { name: "Layout", exact: true })
		.selectOption("visual-source");

	await source(page).click();
	await page.keyboard.type("## Item\n\n```motoin\n```");
	await expect(source(page)).toContainText("```motoin");

	await page
		.getByRole("button", { name: /^Must be fixed: The block type motoin/ })
		.click();
	const dialog = page.getByRole("dialog", { name: "Problem details" });
	const fix = dialog.getByRole("button", { name: /^Replace with motion/ });
	await expect(fix).toBeVisible();
	await expectAccessible();
	await fix.click();
	await expect(source(page)).toContainText("```motion");
	await expect(page.getByText(/Fixed: Replace with motion/)).toBeVisible();
});

test("the publish checklist lists a blocker, keeps publishing off, and allows it once the text is fixed", async ({
	page,
	expectAccessible,
}) => {
	await signInAdmin(page, "Pia Checklist");
	await draftProtocol(page);

	// The typed block is 15 characters; the cursor stays at its end.
	const typed = "\n```motoin\n```\n";
	await source(page).click();
	await page.keyboard.press("Control+End");
	await page.keyboard.type(typed);
	await expect(source(page)).toContainText("```motoin");

	await page.getByRole("button", { name: "Publish…" }).click();
	const dialog = page.getByRole("dialog");
	await expect(
		dialog.getByText(/The block type motoin is not known/),
	).toBeVisible();
	await expect(
		dialog.getByRole("button", { name: "Publish protocol" }),
	).toBeDisabled();
	await expectAccessible();
	await page.emulateMedia({ colorScheme: "dark" });
	await expectAccessible();
	await page.emulateMedia({ colorScheme: "light" });
	await dialog.getByRole("button", { name: "Close" }).last().click();

	// Delete exactly the typed block: the checklist is empty again and publishing is allowed.
	await source(page).click();
	await page.keyboard.press("Control+End");
	for (let at = 0; at < typed.length; at++) {
		await page.keyboard.press("Backspace");
	}
	await expect(source(page)).not.toContainText("```motoin");
	await page.getByRole("button", { name: "Publish…" }).click();
	await expect(dialog.getByText("Nothing blocks publishing.")).toBeVisible();
	await expect(
		dialog.getByRole("button", { name: "Publish protocol" }),
	).toBeEnabled();
});

/** Types a task line with the value `due` at the end of the draft and opens the publish checklist. */
async function openChecklistWithDue(
	page: import("@playwright/test").Page,
	due: string,
) {
	await source(page).click();
	await page.keyboard.press("Control+End");
	await page.keyboard.type(`\n- [ ] Call the printer {due=${due}}\n`);
	await expect(source(page)).toContainText(`{due=${due}}`);
	await page.getByRole("button", { name: "Publish…" }).click();
	return page.getByRole("dialog");
}

test("the publish checklist applies the quick fix of an error and then allows publishing", async ({
	page,
	expectAccessible,
}) => {
	await signInAdmin(page, "Quinn Quickfix");
	await draftProtocol(page);

	// A relative date in the front matter is an error with a fix that resolves it at the click.
	await source(page).click();
	await page.keyboard.press("Control+Home");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Shift+End");
	await page.keyboard.type("date: +1w");
	await expect(source(page)).toContainText("date: +1w");
	await page.getByRole("button", { name: "Publish…" }).click();
	const dialog = page.getByRole("dialog");
	await expect(
		dialog.getByRole("button", { name: "Publish protocol" }),
	).toBeDisabled();
	await expectAccessible();
	await dialog
		.getByRole("button", { name: /^Replace with \d{4}-\d{2}-\d{2}/ })
		.click();
	await expect(source(page)).not.toContainText("date: +1w");
	await expect(dialog.getByText("Nothing blocks publishing.")).toBeVisible();
	await expect(
		dialog.getByRole("button", { name: "Publish protocol" }),
	).toBeEnabled();
});

test("the publish checklist ignores an error with a reason and allows publishing", async ({
	page,
	expectAccessible,
}) => {
	await signInAdmin(page, "Ida Ignore");
	await draftProtocol(page);

	const dialog = await openChecklistWithDue(page, "soon");
	await expect(
		dialog.getByRole("button", { name: "Publish protocol" }),
	).toBeDisabled();
	await dialog
		.getByRole("textbox", { name: /Reason for ignoring/ })
		.fill("agreed at the meeting");
	await dialog
		.getByRole("button", { name: /^Ignore and allow publishing/ })
		.click();
	await expect(dialog.getByText("Ignored errors (1)")).toBeVisible();
	await expect(
		dialog.getByRole("button", { name: "Publish protocol" }),
	).toBeEnabled();
	await expect(source(page)).toContainText("lint-ignore core/schema-invalid");
	await expectAccessible();
	await page.emulateMedia({ colorScheme: "dark" });
	await expectAccessible();
	await page.emulateMedia({ colorScheme: "light" });
});
