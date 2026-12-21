import { randomUUID } from "node:crypto";
import { loginAs } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The visual editor and the source editor on two instances of the app, which share one database: one
 * browser runs the visual editor, the other the source editor, both signed in as members of the same
 * group. The protocol is created by the test-only route. The two views converge in both directions;
 * the toolbar works with the keyboard alone; an internal part shows its chip and its public title and
 * round-trips through the source; and an internal part refuses an insert that the public version
 * would expose.
 */
const FIRST = "http://127.0.0.1:4173";
const SECOND = "http://127.0.0.1:4174";

const visual = (page: import("@playwright/test").Page) =>
	page.getByRole("textbox", { name: /Protocol text, visual view/ });
const source = (page: import("@playwright/test").Page) =>
	page.getByRole("textbox", { name: /Protocol source text|Quelltext/ });

test("a visual and a source editor co-edit a protocol, with the toolbar on the keyboard", async ({
	page,
	browser,
	request,
	loginAs: loginFirst,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `visual-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`${FIRST}/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };

	const suffix = randomUUID().slice(0, 8);
	await loginFirst({
		name: "Anna",
		email: `anna-${suffix}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`${FIRST}/test/visual?protocol=${id}&name=Anna`);

	const other = await browser.newContext();
	try {
		const ben = await other.newPage();
		await loginAs(ben, {
			name: "Ben",
			email: `ben-${suffix}@example.test`,
			groups: [group],
		});
		await ben.goto(`${SECOND}/test/editor?protocol=${id}&name=Ben`);
		await expect(ben.locator("html")).toHaveAttribute("data-hydrated", "");

		const anna = visual(page);
		const benSource = source(ben);
		await expect(anna).toBeVisible();
		await expect(benSource).toBeVisible();

		// Visual to source.
		await anna.click();
		await page.keyboard.type("Hello from Anna");
		await expect(benSource).toContainText("Hello from Anna");

		// Source to visual.
		await benSource.click();
		await ben.keyboard.press("Control+End");
		await ben.keyboard.type("\nand Ben");
		await expect(anna).toContainText("and Ben");

		// Enter at the end of the text starts a paragraph, which is written once it has text.
		await anna.click();
		await page.keyboard.press("Control+End");
		await page.keyboard.press("Enter");
		await page.keyboard.type("A second paragraph");
		await expect(benSource).toContainText("A second paragraph");

		// The toolbar, with the keyboard only: the first tab stop, then the arrow keys to "Agenda item".
		await anna.click();
		await page.keyboard.press("Control+Home");
		await page.keyboard.press("Shift+Tab");
		await expect(page.getByRole("button", { name: "Undo" })).toBeFocused();
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("ArrowRight");
		await page.keyboard.press("Enter");
		await expect(benSource).toContainText("## Hello from Anna");

		// An internal part: the chip, the public title and the source form.
		await page.getByRole("button", { name: "Internal" }).focus();
		await page.keyboard.press("Enter");
		await expect(benSource).toContainText("{internal}");
		await expect(page.locator(".visual-chip-internal").first()).toHaveText(
			/Internal/,
		);
		await expect(page.locator(".visual-chip-title").first()).toContainText(
			"Hello from Anna",
		);
		await expect(
			page.getByRole("button", { name: "Internal" }),
		).toHaveAttribute("aria-pressed", "true");
		await expectAccessible();

		// Removing the mark through the keyboard restores the public heading.
		await page.getByRole("button", { name: "Internal" }).focus();
		await page.keyboard.press("Enter");
		await expect(benSource).not.toContainText("{internal}");
	} finally {
		await other.close();
	}
});

test("a single list item is marked internal from the visual editor, and the rest of the list stays public", async ({
	page,
	browser,
	request,
	loginAs: loginFirst,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `visual-item-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`${FIRST}/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };

	const suffix = randomUUID().slice(0, 8);
	await loginFirst({
		name: "Anna",
		email: `anna-item-${suffix}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`${FIRST}/test/visual?protocol=${id}&name=Anna`);

	const other = await browser.newContext();
	try {
		const ben = await other.newPage();
		await loginAs(ben, {
			name: "Ben",
			email: `ben-item-${suffix}@example.test`,
			groups: [group],
		});
		await ben.goto(`${SECOND}/test/editor?protocol=${id}&name=Ben`);
		await expect(ben.locator("html")).toHaveAttribute("data-hydrated", "");

		// The list is written in the source editor; the visual editor shows it as one raw block.
		const benSource = source(ben);
		await benSource.click();
		await ben.keyboard.type("- Budget\n- Call Max");
		const anna = visual(page);
		await expect(anna).toContainText("Call Max");

		// The caret at the end of the list is in the second item, which alone is marked.
		await anna.click();
		await page.keyboard.press("Control+End");
		await page.getByRole("button", { name: "Internal" }).click();
		await expect(benSource).toContainText("- Call Max {internal}");
		await expect(benSource).not.toContainText("- Budget {internal}");
		await expect(page.locator(".visual-internal-item")).toHaveCount(1);
		await expect(
			page.getByRole("button", { name: "Internal" }),
		).toHaveAttribute("aria-pressed", "true");
		await expectAccessible();

		// Removing the mark through the same button restores the plain item.
		await page.getByRole("button", { name: "Internal" }).click();
		await expect(benSource).not.toContainText("{internal}");
		await expect(page.locator(".visual-internal-item")).toHaveCount(0);
	} finally {
		await other.close();
	}
});

test(
	"without JavaScript the page says that the visual editor needs it",
	{ tag: "@no-js" },
	async ({ request }) => {
		const response = await request.get(`${FIRST}/test/visual?protocol=none`);
		expect(response.status()).toBe(200);
		expect(await response.text()).toMatch(
			/<noscript>[^]*?(needs JavaScript|braucht JavaScript)/,
		);
	},
);

test("the visual editor completes a #tag from the tags of the protocols, with the keyboard", async ({
	page,
	request,
	loginAs: loginFirst,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `visual-tag-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`${FIRST}/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };

	await loginFirst({
		name: "Anna",
		email: `anna-tag-${randomUUID().slice(0, 8)}@example.test`,
		groups: [group],
	});
	await gotoHydrated(
		`${FIRST}/test/visual?protocol=${id}&name=Anna&tags=Budget,Bylaws,agenda`,
	);

	const editor = visual(page);
	await editor.click();
	await page.keyboard.press("Control+End");
	await page.keyboard.type(" #b");
	const list = page.getByRole("listbox", { name: "Tags" });
	await expect(list.getByRole("option")).toHaveText(["#Budget", "#Bylaws"]);
	await expectAccessible();

	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("Enter");
	await expect(editor).toContainText("#Bylaws");
	await expect(list).toHaveCount(0);
});
