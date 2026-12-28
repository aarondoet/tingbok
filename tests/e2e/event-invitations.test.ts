import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { Temporal } from "#lib/time/temporal.ts";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import {
	MAIL_WAIT_MS,
	type MailCatcher,
	startMailCatcher,
} from "../helpers/mailpit.ts";
import { expect, test } from "./test.ts";

/*
 * Invitations to events: planning a meeting invites the expected members of its type by mail. The link of the mail
 * takes the answer without a sign-in and without JavaScript, and the answer shows in the attendance panel and on the
 * page of events. Events that people create themselves need a connected calendar, which these instances have not.
 */

// A step that finds nothing fails at once, not only when the long wait for the mail would be over.
test.use({ actionTimeout: 15_000 });

let catcher: MailCatcher;
test.beforeAll(async () => {
	catcher = await startMailCatcher();
});
test.afterAll(async () => {
	await catcher?.stop();
});

/** Adds a group of people with one member on the page of groups. */
async function addGroup(
	page: Page,
	gotoHydrated: (url: string) => Promise<void>,
	group: string,
	member: string,
) {
	await gotoHydrated("/x/builtin/people/groups");
	const add = page.getByRole("region", { name: "Add group" });
	await add.getByRole("textbox", { name: /^Display name/ }).fill(group);
	await add
		.getByRole("textbox", { name: /^Handle/ })
		.fill(group.toLowerCase().replaceAll(" ", "-"));
	await add.getByRole("button", { name: "Add group" }).click();
	const card = page.getByRole("region", { name: group });
	await card.getByRole("combobox", { name: "Add members" }).fill(member);
	await page.getByRole("option", { name: member }).click();
	await card.getByRole("button", { name: "Save members" }).click();
	await expect(
		card.getByRole("textbox", { name: `Role of ${member}` }),
	).toBeVisible();
}

test("a planned meeting invites the expected members, who answer through the link of the mail", async ({
	page,
	browser,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(MAIL_WAIT_MS + 60_000);
	const suffix = randomUUID().slice(0, 8);
	const name = `Ilse Invited ${suffix}`;
	const email = `ilse-${suffix}@example.org`;
	await upsertMockUser({ name, email, groups: ["admin"] });
	await signInAs(page, email);
	const configured = await page.request.get(
		`/test/mail?op=configure&host=${catcher.smtp.host}&port=${catcher.smtp.port}`,
	);
	expect(configured.ok()).toBe(true);
	// The directory gets the person shortly after the sign-in.
	await expect(async () => {
		await gotoHydrated("/x/builtin/people");
		await expect(
			page
				.getByRole("table", { name: "People" })
				.getByRole("button", { name: new RegExp(name) }),
		).toBeVisible({ timeout: 1000 });
	}).toPass({ timeout: 20_000 });
	const group = `Choir ${suffix}`;
	await addGroup(page, gotoHydrated, group, name);

	// The meeting type expects the group.
	const type = `Rehearsal ${suffix}`;
	await gotoHydrated("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(type);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`r${suffix}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const typeId = new URL(page.url()).pathname.split("/").pop()!;
	await gotoHydrated(`/meeting-types/${typeId}`);
	const attendance = page.getByRole("group", {
		name: "Attendance",
		exact: true,
	});
	await attendance
		.getByRole("combobox", { name: "Expected members" })
		.fill(group);
	await page.getByRole("option", { name: group }).click();
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(page.getByText("The settings are saved.")).toBeVisible();
	await expect(
		attendance.getByText("The attendance settings were saved."),
	).toBeVisible();

	// Planning the meeting is all it takes.
	const date = Temporal.Now.plainDateISO().add({ days: 30 }).toString();
	await page.goto("/protocols/new");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption(typeId);
	await page.getByRole("textbox", { name: "Date" }).fill(date);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const protocol = `/protocols/r${suffix}-${date}`;
	await expect(page).toHaveURL(new RegExp(`${protocol}$`));
	const invitations = async () =>
		(await catcher.mails()).filter(
			(mail) =>
				mail.to.includes(email) && mail.subject.startsWith("Invitation:"),
		);
	await expect
		.poll(async () => (await invitations()).length, { timeout: MAIL_WAIT_MS })
		.toBe(1);
	const [mail] = await invitations();
	expect(mail!.attachments).toHaveLength(1);
	const text = await catcher.text(mail!.id);
	const link = /Decline: (\S+)/.exec(text)![1]!;

	// Somebody without an account and without JavaScript: opening the link says nothing yet, sending the form does.
	const context = await browser.newContext({ javaScriptEnabled: false });
	const visitor = await context.newPage();
	await visitor.goto(link);
	await expect(visitor.getByRole("radio", { name: "Decline" })).toBeChecked();
	const invited = visitor.getByRole("list", { name: /^Attendees of/ });
	await expect(invited).toContainText(name);
	await expect(invited).toContainText("No answer yet");
	await visitor.getByRole("radio", { name: "Accept" }).check();
	await visitor.getByRole("button", { name: "Send answer" }).click();
	await expect(visitor.getByText("Your answer was saved.")).toBeVisible();
	await expect(invited).toContainText("Accepted");
	expect(await visitor.content()).not.toContain(email);
	await context.close();

	// The member sees the answer among their invitations, and the editor in the attendance panel.
	await gotoHydrated("/x/builtin/calendar/events");
	const answer = page.getByRole("combobox", { name: /^Your answer to/ });
	await expect(answer).toHaveValue("accepted");
	await expectAccessible();
	await gotoHydrated(protocol);
	const panel = page.getByRole("complementary", { name: "Protocol details" });
	await expect(
		panel.getByRole("listitem").filter({ hasText: name }),
	).toContainText("Accepted");
	await expectAccessible();
});
