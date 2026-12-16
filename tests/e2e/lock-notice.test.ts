import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import {
	MAIL_WAIT_MS,
	type MailCatcher,
	startMailCatcher,
} from "../helpers/mailpit.ts";
import { expect, test } from "./test.ts";

/*
 * The agenda-lock notice: an administrator places the notice on a rule that fires after the agenda is locked,
 * and places a rule that locks the agenda when the protocol is created. Creating the protocol locks its agenda,
 * and the notice reaches its recipient once.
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

test("a notice after the lock reaches its recipient once, when the agenda is locked", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	// The notice waits for the send limit's window, so the test needs more than the default 30 s.
	test.setTimeout(MAIL_WAIT_MS + 60_000);
	await signInAdmin(page, "Lou Lock");
	const suffix = randomUUID().slice(0, 8);
	const address = `lock-${suffix}@example.org`;
	const configured = await page.request.get(
		`/test/mail?op=configure&host=${catcher.smtp.host}&port=${catcher.smtp.port}`,
	);
	expect(configured.ok()).toBe(true);

	await gotoHydrated("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Locked ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`k${suffix}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const typePath = new URL(page.url()).pathname;
	const typeId = typePath.split("/").pop() ?? "";

	// Two rules: lock the agenda when the protocol is created, then notify once it is locked.
	await gotoHydrated(typePath);
	const rules = page.getByRole("region", { name: "Rules", exact: true });
	await rules.getByRole("button", { name: "Add a rule" }).click();
	await rules
		.getByRole("combobox", { name: "When it runs (required)", exact: true })
		.first()
		.selectOption("on-create");
	await rules
		.getByRole("combobox", { name: "Action (required)", exact: true })
		.first()
		.selectOption("core/lock-agenda");
	await rules.getByRole("button", { name: "Add a rule" }).click();
	await rules
		.getByRole("combobox", { name: "When it runs (required)", exact: true })
		.nth(1)
		.selectOption("after-lock");
	await rules
		.getByRole("combobox", { name: "Action (required)", exact: true })
		.nth(1)
		.selectOption("builtin:mail/send-agenda-lock-notice");
	const settings = rules.getByRole("group", {
		name: "Settings of Agenda lock notice",
		exact: true,
	});
	await settings.getByRole("button", { name: "Add entry" }).first().click();
	await settings
		.getByRole("textbox", { name: "Address or @handle", exact: true })
		.fill(address);
	const english = settings.getByRole("group", { name: "English", exact: true });
	await english
		.getByRole("textbox", { name: "Subject", exact: true })
		.fill(`Locked ${suffix}`);
	await english
		.getByRole("textbox", { name: "Body", exact: true })
		.fill("The agenda is locked.");
	await rules.getByRole("button", { name: "Save rules" }).click();
	await expect(rules.getByRole("status")).toHaveText("Rules saved.");
	await expectAccessible();

	// Creating the protocol locks its agenda; the lock queues the notice, which is mailed once.
	await page.goto("/protocols/new");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption(typeId);
	await page.getByRole("textbox", { name: "Date" }).fill(DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	await expect(page).toHaveURL(/\/protocols\/[^/]+$/);
	const notices = async () =>
		(await catcher.mails()).filter((mail) => mail.to.includes(address));
	await expect
		.poll(async () => (await notices()).length, { timeout: MAIL_WAIT_MS })
		.toBe(1);
	expect((await notices())[0]?.subject).toBe(`Locked ${suffix}`);
});
