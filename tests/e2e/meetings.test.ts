import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { addAuthor } from "./author.ts";
import { expect, test } from "./test.ts";
import { signInAdmin } from "./draft.ts";

/*
 * The meetings journeys of `builtin:meetings`: an administrator writes a meeting block into a draft, the type
 * plans the next meeting at each compile, and the sidebar of the draft and the dashboard list that meeting.
 * The date is far in the future, so the journey does not depend on when the suite runs.
 */

const MEETING_DATE = "2999-03-01 18:00";
const PROTOCOL_DATE = "2026-12-24";

/** Creates a meeting type through its plain form; returns its id and its short name. */
async function createType(page: Page) {
	const suffix = randomUUID().slice(0, 8);
	const shortName = `m${suffix}`;
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Board ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const id = new URL(page.url()).pathname.split("/").pop() ?? "";
	return { id, shortName };
}

/** Types the lines of a meeting block at the end of the protocol's source text, one line per Enter. */
async function typeMeetingBlock(page: Page): Promise<void> {
	const source = page.getByRole("textbox", {
		name: /Protocol source text|Quelltext/,
	});
	await source.click();
	await source.press("Control+End");
	for (const line of [
		"",
		"```meeting",
		`date: ${MEETING_DATE}`,
		"title: Board",
		"location: Room 2",
		"```",
	]) {
		await source.press("Enter");
		if (line !== "") await source.pressSequentially(line);
	}
	await expect(source).toContainText("location: Room 2");
}

test("a meeting block plans the next meeting: the draft's sidebar and the dashboard list it, and publishing keeps it", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Mira Meetings");
	const { id, shortName } = await createType(page);

	// The type plans the next meeting at each compile of a draft, and its calendar push is off: a public type's
	// audience is everyone, which the calendar writes per user, and the users of a shared test database pile up.
	// The journey tests the planning and the card; the calendar events are tested in the integration tests.
	// (The test route writes the type's settings.)
	const patch = encodeURIComponent(
		JSON.stringify({ createAtCompile: true, pushToCalendars: false }),
	);
	const set = await page.request.get(
		`/test/meetings?op=type-settings&type=${id}&patch=${patch}`,
	);
	expect(set.status()).toBe(200);

	// A draft with a meeting block, compiled: the block gets its number and the planned protocol is created.
	await page.goto("/protocols/new");
	await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
	await page.getByRole("textbox", { name: "Date" }).fill(PROTOCOL_DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const path = `/protocols/${shortName}-${PROTOCOL_DATE}`;
	await expect(page).toHaveURL(new RegExp(`${path}$`));
	await page.getByRole("button", { name: "Start meeting" }).click();
	await addAuthor(page);
	await typeMeetingBlock(page);
	// The block must reach the server before the compile, which reads the saved text.
	await expect(
		page.getByText("Connected. All changes are saved."),
	).toBeVisible();
	await page.getByRole("button", { name: "Compile draft" }).click();

	// The compile runs as a job after the click, and the planned protocol follows it: reload the draft until the
	// sidebar lists the meeting.
	const details = page.getByRole("complementary", { name: "Protocol details" });
	await expect(async () => {
		await gotoHydrated(path);
		await expect(details.getByText(MEETING_DATE)).toBeVisible({
			timeout: 2_000,
		});
	}).toPass({ timeout: 30_000 });

	// The sidebar of the draft shows the next meeting, with a link to its planned protocol.
	await expect(
		details.getByRole("heading", { level: 2, name: "Next meeting" }),
	).toBeVisible();
	await expect(
		details.getByRole("link", { name: "Open the planned protocol" }),
	).toBeVisible();
	await expectAccessible();

	// Publishing keeps the same planned protocol; the dashboard lists the meeting among the upcoming ones.
	await page.getByRole("button", { name: "Publish…" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Publish protocol" })
		.click();
	await expect(
		page.getByText("This protocol is published and cannot be edited."),
	).toBeVisible();

	await gotoHydrated("/");
	await expect(
		page.getByRole("heading", { level: 2, name: "Next meetings" }),
	).toBeVisible();
	await expect(page.getByText(MEETING_DATE).first()).toBeVisible();
	await expectAccessible();
});
