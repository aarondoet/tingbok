import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect, test } from "../../../../tests/e2e/test.ts";
import { signInAs, upsertMockUser } from "../../../../tests/helpers/login.ts";
import {
	MAIL_WAIT_MS,
	type MailCatcher,
	startMailCatcher,
} from "../../../../tests/helpers/mailpit.ts";

/*
 * Somebody looks for a date with a guest who has no account and with people who got a link in a chat, and plans the
 * meeting. Then they ask an anonymous question.
 */
test.use({ actionTimeout: 15_000 });

let catcher: MailCatcher;
test.beforeAll(async () => {
	catcher = await startMailCatcher();
});
test.afterAll(async () => {
	await catcher?.stop();
});

/** Answers yes to the first date and no to the second. */
async function answerDates(page: Page) {
	const answers = page.getByRole("region", { name: "Your answer" });
	await answers
		.getByRole("radio", { name: "Yes", exact: true })
		.first()
		.check();
	await answers.getByRole("radio", { name: "No", exact: true }).last().check();
	await answers.getByRole("button", { name: "Send answer" }).click();
}

/** Confirms what a dialog asks. */
const confirm = (page: Page, name: string) =>
	page.getByRole("dialog").getByRole("button", { name, exact: true }).click();

test("people find a date and answer a question", async ({
	page,
	browser,
	baseURL,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(2 * MAIL_WAIT_MS + 180_000);
	const suffix = randomUUID().slice(0, 8);
	const organiser = `Ada Adler ${suffix}`;
	const organiserMail = `ada-${suffix}@example.org`;
	const guestMail = `cleo-${suffix}@example.org`;
	await upsertMockUser({
		name: organiser,
		email: organiserMail,
		groups: ["admin"],
	});
	await signInAs(page, organiserMail);
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:people,builtin:attendance,builtin:motions,builtin:mail,tingbok:ballots,tingbok:polls",
	);
	expect(enabled.status(), await enabled.text()).toBe(200);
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
				.getByRole("button", { name: new RegExp(organiser) }),
		).toBeVisible({ timeout: 1000 });
	}).toPass({ timeout: 20_000 });
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Meeting ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`p${suffix}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);

	/** The link in the mail with this subject to the guest. */
	const linkOf = async (subject: string) => {
		const find = async () =>
			(await catcher.mails()).find(
				(mail) => mail.to.includes(guestMail) && mail.subject === subject,
			);
		await expect
			.poll(async () => (await find()) !== undefined, {
				timeout: MAIL_WAIT_MS,
			})
			.toBe(true);
		const text = await catcher.text((await find())!.id);
		expect(text).not.toContain("Bring a friend");
		return /https?:\S+\/answer\?token=\S+/.exec(text)![0];
	};

	// A poll about two dates, with a guest and a link for everybody.
	await gotoHydrated("/x/tingbok/polls");
	await expectAccessible();
	await page.getByRole("link", { name: "New poll" }).click();
	const title = `Summer party ${suffix}`;
	await page.getByRole("textbox", { name: /^Title/ }).fill(title);
	await page.getByRole("textbox", { name: "Text" }).fill("Bring a friend.");
	const day = Temporal.Now.plainDateISO().add({ days: 30 });
	for (const number of [1, 2]) {
		const slot = page.getByRole("group", {
			name: `Date ${number}`,
			exact: true,
		});
		await slot
			.getByRole("textbox", { name: /^Day/ })
			.fill(day.add({ days: number }).toString());
		await slot.getByRole("textbox", { name: /^From/ }).fill("18:00");
		await slot.getByRole("textbox", { name: /^To/ }).fill("20:00");
	}
	await page
		.getByRole("textbox", { name: "Mail addresses of others" })
		.fill(`Cleo Curie <${guestMail}>`);
	await page
		.getByRole("checkbox", { name: "Make a link for everybody" })
		.check();
	await expectAccessible();
	await page.getByRole("button", { name: "Start the poll" }).click();
	await expect(
		page.getByRole("heading", { level: 1, name: title }),
	).toBeVisible();
	const pollUrl = page.url();
	await expect(page.getByText(/^No answer yet: /)).toContainText("Cleo Curie");
	await expectAccessible();
	const shared = await page
		.getByRole("link", { name: /\/answer\?token=/ })
		.innerText();

	// The guest opens the link of the mail. Reading works without JavaScript.
	const personal = await linkOf(`Poll: ${title}`);
	const plain = await browser.newContext({
		baseURL: baseURL!,
		javaScriptEnabled: false,
	});
	const reading = await plain.newPage();
	await reading.goto(personal);
	await expect(reading.getByText("Bring a friend.")).toBeVisible();
	await plain.close();
	const context = await browser.newContext({ baseURL: baseURL! });
	const device = await context.newPage();
	const open = async (url: string) => {
		await device.goto(url);
		await expect(device.locator("html")).toHaveAttribute("data-hydrated", "");
	};
	await open(personal);
	await answerDates(device);
	await expect(device.getByText(/^Your answer is saved/)).toBeVisible();

	// Somebody else has the link for everybody. The first answer gives them a link of their own.
	await open(shared);
	await device.getByRole("textbox", { name: /^Your name/ }).fill("Gus Guest");
	await answerDates(device);
	const kept = device.getByRole("link", { name: /^Keep this link/ });
	await expect(kept).toBeVisible();
	await open((await kept.getAttribute("href"))!);
	await expect(
		device.getByRole("button", { name: "Change answer" }),
	).toBeVisible();
	// The public page meets the same rules as the others.
	await gotoHydrated(shared);
	await expect(page.getByRole("textbox", { name: /^Your name/ })).toBeVisible();
	await expectAccessible();

	// The organiser sees both answers and plans the meeting for the better date.
	await gotoHydrated(pollUrl);
	await expect(page.getByText(/^Yes \(2\): /)).toContainText(
		"Gus Guest (through the shared link)",
	);
	await expect(page.getByText("Suits most")).toHaveCount(1);
	await page.getByRole("radio", { name: "A meeting: plan a protocol" }).check();
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption({ label: `Meeting ${suffix}` });
	await expectAccessible();
	await page.getByRole("button", { name: "Choose this date" }).click();
	await confirm(page, "Choose this date");
	await expect(page.getByText("A meeting is planned for it.")).toBeVisible();
	await expectAccessible();
	await device.reload();
	await expect(device.getByText(/^The date is /)).toBeVisible();
	await expect(
		device.getByRole("link", { name: "Open the planned protocol" }),
	).toHaveCount(0);
	await page.getByRole("link", { name: "Open the planned protocol" }).click();
	await expect(page).toHaveURL(
		new RegExp(`/protocols/p${suffix}-${day.add({ days: 1 })}$`),
	);

	// An anonymous question: the guest votes, and nobody sees a number before the end.
	const question = `Drinks ${suffix}`;
	await gotoHydrated("/x/tingbok/polls/new");
	await page.getByRole("radio", { name: "Ask a question" }).check();
	await page.getByRole("textbox", { name: /^Title/ }).fill(question);
	await page
		.getByRole("textbox", { name: /^Answers to choose from/ })
		.fill("Tea\nCoffee");
	await page.getByRole("checkbox", { name: "Anonymous", exact: true }).check();
	await page
		.getByRole("textbox", { name: "Mail addresses of others" })
		.fill(guestMail);
	await expectAccessible();
	await page.getByRole("button", { name: "Start the poll" }).click();
	await expect(
		page.getByRole("heading", { level: 1, name: question }),
	).toBeVisible();
	await open(await linkOf(`Poll: ${question}`));
	await device.getByRole("button", { name: "Coffee", exact: true }).click();
	await confirm(device, "Cast this vote");
	await expect(device.getByText("Your vote has been cast.")).toBeVisible();
	await page.reload();
	await expect(page.getByText("1 of 2 have answered.")).toBeVisible();
	await expectAccessible();
	await page.getByRole("button", { name: "End the poll" }).click();
	await confirm(page, "End the poll");
	await expect(page.getByRole("row", { name: "Coffee 1" })).toBeVisible();
	await expect(page.getByRole("row", { name: "Tea 0" })).toBeVisible();
	await expectAccessible();
	await open(await linkOf(`Result of the poll: ${question}`));
	await expect(device.getByRole("row", { name: "Coffee 1" })).toBeVisible();
	await context.close();
});
