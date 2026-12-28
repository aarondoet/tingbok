import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { addAuthor, startMeeting } from "../../../../tests/e2e/author.ts";
import { publishDraft } from "../../../../tests/e2e/draft.ts";
import { expect, test } from "../../../../tests/e2e/test.ts";
import { signInAs, upsertMockUser } from "../../../../tests/helpers/login.ts";
import {
	MAIL_WAIT_MS,
	type MailCatcher,
	startMailCatcher,
} from "../../../../tests/helpers/mailpit.ts";

/*
 * A board decides without a meeting: somebody writes a resolution, one member votes in the app and one without an
 * account through the link in the mail, and the next minutes record the result.
 */
test.use({ actionTimeout: 15_000 });

let catcher: MailCatcher;
test.beforeAll(async () => {
	catcher = await startMailCatcher();
});
test.afterAll(async () => {
	await catcher?.stop();
});

type Go = (url: string) => Promise<void>;

/** Adds somebody without an account, who has a mail address. */
async function addPerson(page: Page, go: Go, name: string, email: string) {
	await go("/x/builtin/people");
	const add = page.getByRole("region", { name: "Add person" });
	await add.getByRole("textbox").first().fill(name);
	await add.getByRole("textbox", { name: /mail/i }).fill(email);
	await page.getByRole("button", { name: "Create person" }).click();
	await expect(
		page.getByRole("region", { name: /Person P-\d+/ }).getByText(name),
	).toBeVisible();
}

async function addGroup(page: Page, go: Go, name: string, members: string[]) {
	await go("/x/builtin/people/groups");
	const add = page.getByRole("region", { name: "Add group" });
	await add.getByRole("textbox", { name: /^Display name/ }).fill(name);
	await add
		.getByRole("textbox", { name: /^Handle/ })
		.fill(name.toLowerCase().replaceAll(" ", "-"));
	await add.getByRole("button", { name: "Add group" }).click();
	const card = page.getByRole("region", { name });
	for (const member of members) {
		await card.getByRole("combobox", { name: "Add members" }).fill(member);
		await page.getByRole("option", { name: member }).click();
	}
	await card.getByRole("button", { name: "Save members" }).click();
	await expect(
		card.getByRole("textbox", { name: `Role of ${members.at(-1)}` }),
	).toBeVisible();
}

async function addCategory(page: Page, go: Go, name: string) {
	await go("/admin/plugins");
	const categories = page.getByRole("region", { name: "Vote categories" });
	await categories.getByRole("button", { name: "Add category" }).click();
	const entry = categories
		.getByRole("group", { name: /^Category \d+$/ })
		.last();
	await entry.getByRole("textbox", { name: "Name" }).fill(name);
	await entry
		.getByRole("textbox", { name: "Key" })
		.fill(name.toLowerCase().replaceAll(" ", "-"));
	await categories.getByRole("button", { name: "Save categories" }).click();
	await expect(categories.getByText("Saved.")).toBeVisible();
}

/** Votes on the page that is open. */
async function vote(page: Page, option: string) {
	await page.getByRole("button", { name: option, exact: true }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Cast this vote" })
		.click();
}

test("a board decides by circulation, and the next minutes record it", async ({
	page,
	browser,
	baseURL,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(MAIL_WAIT_MS + 240_000);
	const suffix = randomUUID().slice(0, 8);
	const chair = `Ada Adler ${suffix}`;
	const guest = `Cleo Curie ${suffix}`;
	const guestMail = `cleo-${suffix}@example.org`;
	const chairMail = `ada-${suffix}@example.org`;
	const title = `New laptop ${suffix}`;
	await upsertMockUser({ name: chair, email: chairMail, groups: ["admin"] });
	await signInAs(page, chairMail);
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:people,builtin:attendance,builtin:motions,builtin:mail,tingbok:ballots,tingbok:circulation",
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
				.getByRole("button", { name: new RegExp(chair) }),
		).toBeVisible({ timeout: 1000 });
	}).toPass({ timeout: 20_000 });
	await addPerson(page, gotoHydrated, guest, guestMail);
	await addGroup(page, gotoHydrated, `Board ${suffix}`, [chair, guest]);
	await addCategory(page, gotoHydrated, `Majority ${suffix}`);

	// The meeting type gets a kind of resolution, which is saved together with it.
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Meeting ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`z${suffix}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const typeId = new URL(page.url()).pathname.split("/").pop()!;
	await gotoHydrated(`/meeting-types/${typeId}`);
	const kinds = page.getByRole("group", {
		name: "Resolutions by circulation",
		exact: true,
	});
	await kinds.getByRole("button", { name: "Add a kind of resolution" }).click();
	await kinds
		.getByRole("combobox", { name: /^Who votes/ })
		.selectOption({ label: `Board ${suffix}` });
	await kinds
		.getByRole("combobox", { name: /^Majority/ })
		.selectOption({ label: `Majority ${suffix}` });
	await kinds
		.getByRole("checkbox", { name: /^They get a personal link/ })
		.check();
	await expectAccessible();
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(
		kinds.getByText("The kind of resolution was saved."),
	).toBeVisible();

	// The next meeting is planned.
	const date = Temporal.Now.plainDateISO().add({ days: 30 }).toString();
	await page.goto("/protocols/new");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption(typeId);
	await page.getByRole("textbox", { name: "Date" }).fill(date);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const protocol = `/protocols/z${suffix}-${date}`;
	await expect(page).toHaveURL(new RegExp(`${protocol}$`));

	// A draft with a file.
	await gotoHydrated("/x/tingbok/circulation");
	await expectAccessible();
	await page
		.getByRole("link", { name: `New resolution: Meeting ${suffix}` })
		.click();
	await page.getByRole("textbox", { name: /^Title/ }).fill(title);
	await page
		.getByRole("textbox", { name: "Text of the resolution" })
		.fill("We buy a laptop for the office.");
	await expectAccessible();
	await page.getByRole("button", { name: "Save the draft" }).click();
	const heading = page.getByRole("heading", { level: 1, name: title });
	await expect(heading).toBeVisible();
	const number = (await heading.innerText()).split(" ")[0]!;
	await page.getByLabel("Add files").setInputFiles({
		name: "offer.txt",
		mimeType: "text/plain",
		buffer: Buffer.from("900 euros"),
	});
	await expect(page.getByRole("link", { name: "offer.txt" })).toBeVisible();
	await expect(page.getByText("2 people can vote.")).toBeVisible();
	await expectAccessible();
	await page.getByRole("button", { name: "Start the vote" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Start the vote" })
		.click();
	await expect(page.getByText("0 of 2 have voted.")).toBeVisible();

	// The guest opens the link of the mail. Reading works without JavaScript.
	const subject = `Please vote: ${number} ${title}`;
	const invitation = async () =>
		(await catcher.mails()).find(
			(mail) => mail.to.includes(guestMail) && mail.subject === subject,
		);
	await expect
		.poll(async () => (await invitation()) !== undefined, {
			timeout: MAIL_WAIT_MS,
		})
		.toBe(true);
	const text = await catcher.text((await invitation())!.id);
	expect(text).not.toContain("We buy a laptop");
	const link = /https?:\S+\/vote\?token=\S+/.exec(text)![0];
	const plain = await browser.newContext({
		baseURL: baseURL!,
		javaScriptEnabled: false,
	});
	const reading = await plain.newPage();
	await reading.goto(link);
	await expect(
		reading.getByText("We buy a laptop for the office."),
	).toBeVisible();
	const file = await reading.request.get(
		(await reading
			.getByRole("link", { name: "offer.txt" })
			.getAttribute("href"))!,
	);
	expect(await file.text()).toBe("900 euros");
	await plain.close();
	const context = await browser.newContext({ baseURL: baseURL! });
	const device = await context.newPage();
	await device.goto(link);
	await expect(device.locator("html")).toHaveAttribute("data-hydrated", "");
	await device
		.getByRole("textbox", { name: "Comment" })
		.fill("Please buy a used one.");
	await device.getByRole("button", { name: "Save comment" }).click();
	await expect(device.getByText("Your comment was saved.")).toBeVisible();
	// The public page meets the same rules as the others.
	await gotoHydrated(link);
	await expectAccessible();
	await vote(device, "For");
	await expect(device.getByText("1 of 2 have voted.")).toBeVisible();
	await expect(device.getByText("Your vote has been cast.")).toBeVisible();

	// The chair sees that somebody voted, but neither the vote nor the comment. The last vote ends it.
	await gotoHydrated("/x/tingbok/circulation");
	await expect(page.getByText("Your vote is missing").first()).toBeVisible();
	await page.getByRole("link", { name: `${number} ${title}` }).click();
	await expect(page.getByText("1 of 2 have voted.")).toBeVisible();
	await expect(page.getByText("Please buy a used one.")).toHaveCount(0);
	await vote(page, "For");
	await expect(
		page.getByText("2 for, 0 against, 0 abstained, of 2 who could vote"),
	).toBeVisible();
	await expect(page.getByText("Please buy a used one.")).toBeVisible();
	await expect(
		page.getByText(`Voted through a personal link: ${guest}`),
	).toBeVisible();
	const motion = page.getByRole("link", { name: /^Motion M-\d+$/ });
	await expect(async () => {
		await page.reload();
		await expect(motion).toBeVisible({ timeout: 2_000 });
	}).toPass({ timeout: 30_000 });
	await expectAccessible();
	await device.reload();
	await expect(device.getByText("Accepted").first()).toBeVisible();
	await context.close();

	// The planned protocol holds the record, and the published one shows it.
	const source = page.getByRole("textbox", { name: /Protocol source text/ });
	await expect(async () => {
		await gotoHydrated(protocol);
		await expect(
			page.getByText("Resolutions by circulation").first(),
		).toBeVisible({ timeout: 3_000 });
	}).toPass({ timeout: 30_000 });
	await startMeeting(page);
	await addAuthor(page);
	await expect(source).toContainText(`resolution: ${number}`);
	await page.getByRole("button", { name: "Compile draft" }).click();
	const record = page.getByRole("region", {
		name: "Resolution by circulation",
		exact: true,
	});
	await expect(record.getByText(`${number} ${title}`)).toBeVisible();
	await expectAccessible();
	await publishDraft(page);
	await expect(record.getByText("2 for, 0 against, 0 abstained")).toBeVisible();
	await expect(
		record.getByText("1 vote came through a personal link."),
	).toBeVisible();
	await expect(record).not.toContainText(guest);
	await expectAccessible();
});
