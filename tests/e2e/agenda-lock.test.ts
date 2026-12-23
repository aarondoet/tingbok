import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { loginAs } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The agenda lock as an editor meets it (P9-3): Anna's page still shows the agenda unlocked when an
 * administrator's instance locks it. Her next change to the headings goes to the server, which refuses
 * it. The page then says why at once and locks its editors (the move controls are disabled, the text is
 * read-only), with no reload. Ben, who opens the protocol afterwards on the other instance, sees the
 * lock and the agenda without the refused heading. The lock is set on the second instance and enforced
 * on the first, so the check crosses instances.
 */
const FIRST = "http://127.0.0.1:4173";
const SECOND = "http://127.0.0.1:4174";

const source = (page: Page) =>
	page.getByRole("textbox", { name: /Protocol source text|Quelltext/ });

/** The visible connection text, and the spoken one (the live region with the same connection). */
const shown = (page: Page) => page.locator(".connection-status-text");
const spoken = (page: Page, text: RegExp) =>
	page.getByRole("status").filter({ hasText: text });

test("a change the lock refuses says why and locks the editors at once, without a reload", async ({
	page,
	browser,
	request,
	loginAs: loginFirst,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `agenda-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`${FIRST}/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id, slug } = (await created.json()) as { id: string; slug: string };

	const suffix = randomUUID().slice(0, 8);
	await loginFirst({
		name: "Anna",
		email: `anna-agenda-${suffix}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`${FIRST}/protocols/${slug}`);
	await expect(shown(page)).toHaveText("Connected. All changes are saved.");
	// The visual pane (with the agenda's move controls) is off by default: show it next to the source.
	await page
		.getByRole("combobox", { name: "Layout" })
		.selectOption({ label: "Visual and source editors" });

	// Two agenda items, saved while the agenda is still unlocked.
	await source(page).click();
	await page.keyboard.type("## One\n\nbody\n\n## Two\n");
	await expect(shown(page)).toHaveText("Connected. All changes are saved.");
	const moveDown = page
		.getByRole("button", { name: "Move agenda item down" })
		.first();
	await expect(moveDown).toBeEnabled();

	// An administrator locks the agenda on the other instance; Anna's open page does not learn of it.
	const locked = await request.get(
		`${SECOND}/test/agenda-lock?protocol=${encodeURIComponent(id)}`,
	);
	expect(locked.ok()).toBe(true);
	await expect(moveDown).toBeEnabled();

	// Anna adds a heading: her page is not yet locked, so the change is sent, and the server refuses it.
	await source(page).click();
	await page.keyboard.press("Control+End");
	// One edit: typed key by key, the refusal can lock the editor after "## " and leave an empty heading.
	await page.keyboard.insertText("\n## Zero\n");
	await expect(shown(page)).toHaveText(
		/^Not saved: the agenda is locked, so this change to its headings was refused\./,
	);
	await expect(
		spoken(page, /^Not saved: the agenda is locked, so this change/),
	).toHaveCount(1);

	// The editors are locked at once: the move controls are disabled, and typing no longer changes the text.
	await expect(moveDown).toBeDisabled();
	await expect(
		page.getByRole("button", { name: "Move agenda item up" }).first(),
	).toBeDisabled();
	await source(page).click();
	await page.keyboard.type("more words");
	await expect(source(page)).not.toContainText("more words");

	await expectAccessible();

	// Ben opens the protocol on the other instance: the lock and the agenda as the server has it.
	const other = await browser.newContext();
	try {
		const ben = await other.newPage();
		await loginAs(ben, {
			name: "Ben",
			email: `ben-agenda-${suffix}@example.test`,
			groups: [group],
		});
		await ben.goto(`${SECOND}/protocols/${slug}`);
		await expect(ben.locator("html")).toHaveAttribute("data-hydrated", "");
		await expect(
			ben.getByText(/The agenda has been locked since/),
		).toBeVisible();
		await expect(source(ben)).toContainText("## Two");
		await expect(source(ben)).not.toContainText("## Zero");
	} finally {
		await other.close();
	}
});
