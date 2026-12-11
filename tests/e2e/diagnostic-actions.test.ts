import { randomUUID } from "node:crypto";
import { loginAs } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The diagnostic actions of the editors on two instances of the app, which share one database: one
 * browser on each, both signed in as members of the same group. Anna ignores a warning from the
 * source editor's problems panel (the instance comment and then the agenda item's attribute) and
 * removes the ignore again; what she does shows as ignored for Ben on the other instance, in his
 * visual and source views.
 */
const FIRST = "http://127.0.0.1:4173";
const SECOND = "http://127.0.0.1:4174";

const source = (page: import("@playwright/test").Page) =>
	page.getByRole("textbox", { name: /Protocol source text|Quelltext/ });

test("a suppression made on one instance shows as ignored on the other, and can be removed", async ({
	page,
	browser,
	request,
	loginAs: loginFirst,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `diag-${randomUUID().slice(0, 8)}`;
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
	await gotoHydrated(`${FIRST}/test/editor?protocol=${id}&name=Anna`);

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

		const anna = source(page);
		await anna.click();
		await page.keyboard.type("## Item\n\n![](x.png)");
		await expect(source(ben)).toContainText("![](x.png)");

		// Anna opens the problems panel and ignores the missing alternative text for this instance.
		await page.getByRole("button", { name: /Problems \([1-9]/ }).click();
		const panel = page.getByRole("region", { name: "Problems" });
		await panel
			.getByRole("button", {
				name: /^Ignore this instance: .*alternative text/,
			})
			.click();
		await expect(source(ben)).toContainText("lint-ignore core/image-alt");
		await expectAccessible();

		// For Ben, on the other instance, the marker of the visual editor is the "Ignored" chip.
		await ben
			.getByRole("combobox", { name: "Layout", exact: true })
			.selectOption("visual-source");
		await expect(
			ben.getByRole("button", { name: /^Ignored: .*alternative text/ }),
		).toBeVisible();

		// Anna takes the ignore away again.
		await panel
			.getByRole("button", { name: /^Remove ignore: .*alternative text/ })
			.click();
		await expect(source(ben)).not.toContainText("lint-ignore");

		// And ignores it for the whole agenda item.
		await panel
			.getByRole("button", {
				name: /^Ignore in this agenda item: .*alternative text/,
			})
			.click();
		await expect(source(ben)).toContainText(
			"## Item {lint-ignore=core/image-alt}",
		);
	} finally {
		await other.close();
	}
});

/*
 * A quick fix applied by Anna on the first instance reaches Ben on the second, and Anna's undo takes
 * back her fix only: Ben's own line stays.
 */
test("a quick fix applied on one instance appears on the other and undoes for its author only", async ({
	page,
	browser,
	request,
	loginAs: loginFirst,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `fix-${randomUUID().slice(0, 8)}`;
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
	await gotoHydrated(`${FIRST}/test/editor?protocol=${id}&name=Anna`);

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

		await source(page).click();
		await page.keyboard.type("## Item\n\n```motoin\n```");
		await expect(source(ben)).toContainText("```motoin");

		await page.getByRole("button", { name: /Problems \([1-9]/ }).click();
		const panel = page.getByRole("region", { name: "Problems" });
		const fix = panel.getByRole("button", { name: /^Replace with motion: / });
		await expect(fix).toBeVisible();
		await expectAccessible();
		await fix.click();
		await expect(source(ben)).toContainText("```motion");
		await expect(page.getByText(/Fixed: Replace with motion/)).toBeVisible();

		// Ben adds a line; Anna's undo takes back her fix only.
		await source(ben).click();
		await ben.keyboard.press("Control+End");
		await ben.keyboard.type("\n\nBen was here");
		await expect(source(page)).toContainText("Ben was here");
		await source(page).click();
		await page.keyboard.press("Control+z");
		await expect(source(ben)).toContainText("```motoin");
		await expect(source(ben)).toContainText("Ben was here");
	} finally {
		await other.close();
	}
});
