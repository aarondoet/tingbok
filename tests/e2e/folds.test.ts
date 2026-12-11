import { randomUUID } from "node:crypto";
import { expect, test } from "./test.ts";

/*
 * The visual editor and the source editor on one page, sharing one fold state (SPEC §7.7). Anna types an
 * agenda in the source pane, collapses an agenda item in the visual pane and sees the source pane collapse
 * with it, then folds and unfolds every heading with the keyboard, and collapses an item in the source
 * pane that the visual pane follows. Folding never changes the text.
 */
const FIRST = "http://127.0.0.1:4173";

test("the visual and the source editor share one fold state, and the shortcut folds both", async ({
	page,
	request,
	loginAs,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `folds-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`${FIRST}/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };
	await loginAs({
		name: "Anna",
		email: `anna-${randomUUID().slice(0, 8)}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`${FIRST}/test/folds?protocol=${id}&name=Anna`);

	const visual = page.getByRole("textbox", {
		name: /Protocol text, visual view/,
	});
	const source = page.getByRole("textbox", {
		name: /Protocol source text|Quelltext/,
	});
	await source.click();
	await page.keyboard.type(
		"## Welcome\n\nHello there\n\n### Details\n\nSome detail\n\n## Decisions\n\nDecided",
	);

	// The visual pane collapses an agenda item; the source pane collapses the same section.
	await visual
		.getByRole("button", { name: "Collapse agenda item: Welcome" })
		.click();
	await expect(
		visual.getByRole("button", { name: "Expand agenda item: Welcome" }),
	).toBeVisible();
	await expect(source).not.toContainText("Hello there");
	await expect(source.locator(".visual-fold-summary")).toContainText(
		"1 subheading hidden",
	);
	await expect(source.locator(".visual-fold-summary")).toContainText(
		"2 lines hidden",
	);
	await expect(visual.locator(".visual-fold-summary")).toContainText(
		"2 lines hidden",
	);

	// The shortcut folds every heading and unfolds them again, from the keyboard alone.
	await visual.click();
	await page.keyboard.press("Control+Alt+BracketLeft");
	await expect(source).not.toContainText("Decided");
	await page.keyboard.press("Control+Alt+BracketRight");
	await expect(source).toContainText("Decided");
	await expect(source).toContainText("Hello there");

	// A section collapsed in the source pane is collapsed in the visual pane too.
	await source
		.getByRole("button", { name: "Collapse agenda item: Decisions" })
		.click();
	await expect(
		visual.getByRole("button", { name: "Expand agenda item: Decisions" }),
	).toBeVisible();
	await expectAccessible();
});
