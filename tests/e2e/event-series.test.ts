import { randomUUID } from "node:crypto";
import { type FakeCaldav, startFakeCaldav } from "@tingbok/plugin-sdk/testing";
import { Temporal } from "#lib/time/temporal.ts";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { ownAppTest } from "./own-app.ts";
import { expect } from "./test.ts";

/*
 * Events people create themselves: a member connects a calendar, creates an event that repeats, moves one of its
 * dates and cancels the later ones, and the calendar server has each step. The app instance is the test's own, because
 * it may reach a calendar server on this machine, which the shared one refuses.
 */

const test = ownAppTest(4700, { CALDAV_ALLOW_PRIVATE: "http://127.0.0.1" });
test.use({ actionTimeout: 15_000 });

let caldav: FakeCaldav;
test.beforeAll(async () => {
	caldav = await startFakeCaldav({
		username: "cara",
		password: "pw",
		calendars: [{ name: "private", displayName: "Private" }],
	});
});
test.afterAll(async () => {
	await caldav?.close();
});

/** The calendar texts on the server that name a title, without the folds of long lines. */
const copiesOf = (title: string) =>
	[...caldav.objects.values()]
		.map(({ data }) => data.replaceAll("\r\n ", ""))
		.filter((data) => data.includes(`SUMMARY:${title}`));

/** An event reaches the calendar server through jobs, each of which may wait for the queue's next look. */
const SYNCED = { timeout: 30_000 };

test("a member creates a series, moves one date and cancels the later ones", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(120_000);
	const suffix = randomUUID().slice(0, 8);
	const email = `series-${suffix}@example.org`;
	await upsertMockUser({
		name: `Cara Series ${suffix}`,
		email,
		groups: ["admin"],
	});
	await signInAs(page, email);

	await gotoHydrated("/settings");
	await page
		.getByRole("textbox", { name: "Name", exact: true })
		.fill("My calendars");
	await page.getByRole("textbox", { name: "Server address" }).fill(caldav.url);
	await page.getByRole("textbox", { name: "User name" }).fill("cara");
	await page.getByLabel("Password").fill("pw");
	await page.getByRole("button", { name: "Save account" }).click();
	await expect(page.getByText("The account was saved.")).toBeVisible();
	await page.getByRole("checkbox", { name: "Send events here" }).check();
	await expect(
		page.getByRole("checkbox", { name: "Send events here" }),
	).toBeChecked();

	// Every Monday, from one in two to three weeks on.
	const title = `Choir ${suffix}`;
	const today = Temporal.Now.plainDateISO();
	const first = today.add({ days: 22 - today.dayOfWeek });
	const day = (weeks: number) => first.add({ weeks }).toString();
	const compact = (weeks: number) => day(weeks).replaceAll("-", "");
	await gotoHydrated("/x/builtin/calendar/events");
	await page.getByRole("textbox", { name: "Title", exact: true }).fill(title);
	await page
		.getByRole("textbox", { name: "Start", exact: true })
		.fill(`${day(0)}T18:00`);
	await page
		.getByRole("textbox", { name: "End (optional)" })
		.fill(`${day(0)}T20:00`);
	await page.getByRole("checkbox", { name: "The event repeats" }).check();
	await expect(page.getByRole("checkbox", { name: "Monday" })).toBeChecked();
	await expectAccessible();
	await page.getByRole("button", { name: "Create event" }).click();
	await expect(page.getByText("The event was created.")).toBeVisible();
	await expect(
		page.getByText("Repeats: Every week on Monday", { exact: true }),
	).toBeVisible();
	await expect.poll(() => copiesOf(title), SYNCED).toHaveLength(1);
	expect(copiesOf(title)[0]).toContain("RRULE:FREQ=WEEKLY;BYDAY=MO");

	// The second date is an hour later, for once.
	const change = page.getByRole("button", { name: `Change event: ${title}` });
	await change.click();
	const dialog = page.getByRole("dialog", { name: `Change “${title}”` });
	await dialog
		.getByRole("combobox", { name: "Date", exact: true })
		.selectOption({ index: 1 });
	const start = dialog.getByRole("textbox", { name: "Start" });
	await expect(start).toHaveValue(new RegExp(`^${day(1)}T18:00`));
	await start.fill(`${day(1)}T19:00`);
	await dialog
		.getByRole("textbox", { name: "End (optional)" })
		.fill(`${day(1)}T21:00`);
	await expectAccessible();
	await dialog.getByRole("button", { name: "Save changes" }).click();
	await expect(page.getByText("The event was changed.")).toBeVisible();
	await expect
		.poll(() => copiesOf(title)[0], SYNCED)
		.toMatch(new RegExp(`RECURRENCE-ID[^\r\n]*:${compact(1)}T180000`));

	// From the fourth date on there is no choir any more.
	await page.getByRole("button", { name: `Cancel event: ${title}` }).click();
	const question = page.getByRole("alertdialog").or(page.getByRole("dialog"));
	await question
		.getByRole("combobox", { name: "Which dates?" })
		.selectOption("This date and all following");
	await question
		.getByRole("combobox", { name: "Date", exact: true })
		.selectOption({ index: 3 });
	await expectAccessible();
	await question.getByRole("button", { name: "Cancel event" }).click();
	await expect(page.getByText("The event was cancelled.")).toBeVisible();
	await expect.poll(() => copiesOf(title)[0], SYNCED).toContain("UNTIL=");
	await expect(
		page.getByText(/Repeats: Every week on Monday, until/),
	).toBeVisible();
});
