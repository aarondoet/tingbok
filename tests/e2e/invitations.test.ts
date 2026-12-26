import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import {
	MAIL_WAIT_MS,
	type MailCatcher,
	startMailCatcher,
} from "../helpers/mailpit.ts";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * Invitations: an administrator adds an invitation rule that fires when a protocol is created. The
 * invitation reaches its recipient with the agenda of that protocol in the text, once per protocol: a
 * second protocol brings a second invitation, not a repeat of the first.
 */

const DATE = "2026-12-24";
let catcher: MailCatcher;

test.beforeAll(async () => {
	catcher = await startMailCatcher();
});
test.afterAll(async () => {
	await catcher?.stop();
});

async function signInAdmin(page: Page, name: string) {
	const suffix = randomUUID().slice(0, 8);
	const email = `${name}-${suffix}@example.org`;
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

/** Creates a protocol of the type at `typePath` on `date`; returns its path. */
async function createProtocol(page: Page, typeId: string, date: string) {
	await page.goto("/protocols/new");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption(typeId);
	await page.getByRole("textbox", { name: "Date" }).fill(date);
	await page.getByRole("button", { name: "Create protocol" }).click();
	await expect(page).toHaveURL(/\/protocols\/[^/]+$/);
	return new URL(page.url()).pathname;
}

test("an invitation rule mails the agenda of a new protocol, once per protocol", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	// The mails wait for the send limit's window, so the test needs more than the default 30 s.
	test.setTimeout(MAIL_WAIT_MS + 60_000);
	await signInAdmin(page, "Ina Invite");
	const suffix = randomUUID().slice(0, 8);
	const address = `invitee-${suffix}@example.org`;
	const configured = await page.request.get(
		`/test/mail?op=configure&host=${catcher.smtp.host}&port=${catcher.smtp.port}`,
	);
	expect(configured.ok()).toBe(true);

	// A meeting type with one agenda item, which every new protocol starts with.
	await gotoHydrated("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Invited ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`i${suffix}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const typePath = new URL(page.url()).pathname;
	const typeId = typePath.split("/").pop() ?? "";

	await gotoHydrated(typePath);
	await page.getByRole("button", { name: "Add item" }).first().click();
	await page
		.getByRole("textbox", { name: "Title (required)", exact: true })
		.first()
		.fill("Budget review");
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(page.getByText("The settings are saved.")).toBeVisible();

	// The invitation rule: fires when the protocol is created, mails one recipient in English.
	await gotoHydrated(typePath);
	const rules = page.getByRole("region", { name: "Rules", exact: true });
	await rules.getByRole("button", { name: "Add a rule" }).click();
	await rules
		.getByRole("combobox", { name: "When it runs (required)", exact: true })
		.selectOption("on-create");
	await rules
		.getByRole("combobox", { name: "Action (required)", exact: true })
		.selectOption("builtin:mail/send-invitation");
	const settings = rules.getByRole("group", {
		name: "Settings of Invitation",
		exact: true,
	});
	await settings.getByRole("button", { name: "Add entry" }).first().click();
	await settings
		.getByRole("textbox", { name: "Address or @handle", exact: true })
		.fill(address);
	const english = settings.getByRole("group", { name: "English", exact: true });
	await english
		.getByRole("textbox", { name: "Subject", exact: true })
		.fill(`Invitation ${suffix}`);
	const body = english.getByRole("textbox", { name: "Body", exact: true });
	const saveRules = rules.getByRole("button", { name: "Save rules" });
	// A template that cannot be rendered is refused.
	await body.fill("Agenda:\n{{ agenda");
	await saveRules.click();
	await expect(
		rules.getByText(/A rule's settings do not fit its action/),
	).toBeVisible();
	await body.fill("Agenda:\n{{ agenda }}");
	await saveRules.click();
	await expect(rules.getByRole("status")).toHaveText("Rules saved.");
	await expectAccessible();

	// Creating the protocol fires the rule: one invitation, with the agenda in its text.
	await createProtocol(page, typeId, DATE);
	const invitations = async () =>
		(await catcher.mails()).filter((mail) => mail.to.includes(address));
	await expect
		.poll(async () => (await invitations()).length, { timeout: MAIL_WAIT_MS })
		.toBe(1);
	const [first] = await invitations();
	expect(first?.subject).toBe(`Invitation ${suffix}`);
	expect(await catcher.text(first!.id)).toContain("Budget review");

	// A second protocol of the same type brings its own invitation, and the first is not repeated.
	await createProtocol(page, typeId, "2026-12-31");
	await expect
		.poll(async () => (await invitations()).length, { timeout: MAIL_WAIT_MS })
		.toBe(2);
});
