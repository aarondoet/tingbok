import { expect, test } from "./test.ts";
import { draftProtocol, signInAdmin } from "./draft.ts";

/*
 * The "Upcoming" block in a draft and at publication. The end-to-end instance has no calendar server (it accepts
 * only public https calendar servers), so no calendar is shared: a block that names the meeting type's calendar
 * shows no events, and a block that names a calendar which is not shared is refused in the preview, by Capture
 * now and when the protocol is published. A publish that is allowed writes the block's captured list.
 */

const source = (page: import("@playwright/test").Page) =>
	page.getByRole("textbox", { name: /Protocol source text|Quelltext/ });

const block = (page: import("@playwright/test").Page) =>
	page.getByRole("region", { name: "Upcoming events" });

const REFUSED =
	"This block names a calendar that is not shared. A protocol can show only shared calendars.";

/** A bare block (its content is the front matter only). */
const upcoming = (calendars: string) =>
	`\`\`\`calendar\nrange: P7D\ncalendars: [${calendars}]\n\`\`\`\n`;

test("a draft's block shows its state, refuses a calendar that is not shared, and refuses to publish", async ({
	page,
	expectAccessible,
}) => {
	await signInAdmin(page, "Bea Block");
	await draftProtocol(page);

	await source(page).click();
	await page.keyboard.insertText(upcoming("type"));
	await expect(block(page).getByText("No events in this range.")).toBeVisible();
	await expectAccessible();
	await block(page).getByRole("button", { name: "Capture now" }).click();
	await expect(
		block(page).getByText("The events were captured into the protocol."),
	).toBeVisible();

	// A calendar that is not shared: the preview says so, and so does Capture now.
	await source(page).click();
	// Only the calendars line of the block (the last one) changes: the front matter stays as it is.
	await page.keyboard.press("ControlOrMeta+End");
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("ArrowUp");
	await page.keyboard.press("End");
	for (let i = 0; i < 5; i++) await page.keyboard.press("Shift+ArrowLeft");
	await page.keyboard.insertText("not-a-calendar]");
	await expect(block(page).getByText(REFUSED)).toBeVisible();
	await block(page).getByRole("button", { name: "Capture now" }).click();
	await expect(block(page).getByText(REFUSED)).toBeVisible();

	// Publishing asks the block first, and the refusal keeps the protocol a draft.
	await page.getByRole("button", { name: "Publish…" }).click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("button", { name: "Publish protocol" }).click();
	await expect(dialog.getByText(REFUSED)).toBeVisible();
	await expect(
		page.getByText("This protocol is published and cannot be edited."),
	).toHaveCount(0);
});

test("publishing replaces a hand-typed body of the block with its captured list", async ({
	page,
}) => {
	await signInAdmin(page, "Pia Publish");
	await draftProtocol(page);

	// A block with a body (the strict form): the body is what the capture replaces.
	await source(page).click();
	await page.keyboard.insertText(
		"```calendar\n---\nrange: P7D\ncalendars: [type]\n---\nTyped by hand\n```\n",
	);
	await expect(source(page)).toContainText("Typed by hand");

	await page.getByRole("button", { name: "Publish…" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Publish protocol" })
		.click();
	await expect(
		page.getByText("This protocol is published and cannot be edited."),
	).toBeVisible();
	// The published page shows the block's list, without events here; the hand-typed body is gone.
	await expect(
		page
			.getByRole("group", { name: "Upcoming events" })
			.getByText("No events in this range."),
	).toBeVisible();
	await expect(page.getByText("Typed by hand")).toHaveCount(0);
});
