import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { draftProtocol } from "../../../../tests/e2e/draft.ts";
import { expect, test } from "../../../../tests/e2e/test.ts";
import { signInAs, upsertMockUser } from "../../../../tests/helpers/login.ts";

/*
 * Votes in a meeting with the real people, attendance and motions plugins: the minute taker opens a vote on a motion
 * of the protocol, people vote on their own devices or by roll call, and the result is written into the motion.
 */

test.beforeEach(async ({ page }) => {
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:people,builtin:attendance,builtin:motions,tingbok:ballots",
	);
	expect(enabled.status(), await enabled.text()).toBe(200);
});

/** Signs somebody in who may edit protocols, and gives their name. */
async function signInMember(page: Page, name: string): Promise<string> {
	const suffix = randomUUID().slice(0, 8);
	const fullName = `${name} ${suffix}`;
	const email = `${name.replaceAll(" ", "-")}-${suffix}@example.org`;
	await upsertMockUser({ name: fullName, email, groups: ["admin"] });
	await signInAs(page, email);
	return fullName;
}

/** Records people as present in the sidebar of the protocol. */
async function recordPresent(page: Page, names: string[]): Promise<void> {
	const details = page.getByRole("complementary", { name: "Protocol details" });
	for (const name of names) {
		await expect(async () => {
			// The person of a new account is created shortly after the first sign-in.
			await details
				.getByRole("combobox", { name: "Add a person from the registry" })
				.fill(name);
			await page.getByRole("option", { name }).click({ timeout: 2_000 });
		}).toPass({ timeout: 20_000 });
		await details.getByRole("button", { name: "Add to attendance" }).click();
		await expect(
			details.getByRole("listitem").filter({ hasText: name }),
		).toBeVisible();
	}
}

const source = (page: Page) =>
	page.getByRole("textbox", { name: /Protocol source text/ });

/** Writes a motion at the end of the text, and gives its number once the draft is compiled. */
async function writeMotion(page: Page, text: string): Promise<string> {
	await source(page).click();
	await source(page).press("Control+End");
	await page.keyboard.insertText(`\n\n\`\`\`motion\n${text}\n\`\`\`\n`);
	await expect(source(page)).toContainText(text);
	await expect(
		page.getByText("Connected. All changes are saved."),
	).toBeVisible();
	await page.getByRole("button", { name: "Compile draft" }).click();
	const link = page
		.getByRole("region", { name: /^Preview/ })
		.getByRole("link", { name: /^Vote on M-\d+$/ });
	await expect(link).toBeVisible({ timeout: 30_000 });
	return (await link.innerText()).replace("Vote on ", "");
}

const ballotOf = (page: Page, id: string) =>
	page.getByRole("article", { name: `Vote on ${id}` });

async function castVote(page: Page, id: string, option: string) {
	await ballotOf(page, id)
		.getByRole("button", { name: option, exact: true })
		.click();
	await page.getByRole("button", { name: "Cast this vote" }).click();
	await expect(
		ballotOf(page, id).getByText("Your vote has been cast."),
	).toBeVisible();
}

async function closeVote(page: Page, id: string) {
	await ballotOf(page, id)
		.getByRole("button", { name: "Close the vote" })
		.click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Close the vote" })
		.click();
	await expect(
		ballotOf(page, id).getByText("Closed", { exact: true }),
	).toBeVisible();
}

test("people vote on a motion in secret, and by roll call, and the protocol gets the results", async ({
	page,
	browser,
	baseURL,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(150_000);
	const chair = await signInMember(page, "Berta Ballot");
	const context = await browser.newContext({ baseURL: baseURL! });
	const device = await context.newPage();
	const voter = await signInMember(device, "Vito Voter");

	const path = await draftProtocol(page);
	await gotoHydrated(path);
	await recordPresent(page, [chair, voter]);
	const id = await writeMotion(page, "We buy a new shed.");

	// The link under the motion leads to the form, with the motion chosen.
	await page.getByRole("link", { name: `Vote on ${id}` }).click();
	await expect(page.getByRole("combobox", { name: "Motion" })).toHaveValue(id);
	await expectAccessible();
	await page.getByRole("radio", { name: "On devices, in secret" }).check();
	await page.getByRole("button", { name: "Open the vote" }).click();
	await expect(
		ballotOf(page, id).getByText("0 of 2 votes cast."),
	).toBeVisible();

	// The other voter finds the vote in the protocol.
	await device.goto(path);
	await device.getByRole("link", { name: "Vote now" }).click();
	await castVote(device, id, "Against");
	await castVote(page, id, "For");
	await expect(
		ballotOf(page, id).getByText("2 of 2 votes cast."),
	).toBeVisible();
	await expectAccessible();
	await closeVote(page, id);
	await expect(
		ballotOf(page, id).getByText("1 for, 1 against, 0 abstentions"),
	).toBeVisible();
	await expect(
		ballotOf(device, id).getByText("1 for, 1 against, 0 abstentions"),
	).toBeVisible();
	await context.close();

	await page.getByRole("link", { name: "Back to the protocol" }).click();
	await expect(source(page)).toContainText("votes: 1/1/0", { timeout: 15_000 });

	// The same motion again, by roll call and with the keyboard only.
	await gotoHydrated(new URL(page.url()).pathname);
	await page.getByRole("link", { name: `Vote on ${id}` }).click();
	await page.getByRole("radio", { name: "Roll call" }).check();
	await page.getByRole("button", { name: "Open the vote" }).click();
	const open = page
		.getByRole("article", { name: `Vote on ${id}` })
		.filter({ hasText: "Roll call" });
	await open.getByRole("button", { name: "For", exact: true }).first().focus();
	await page.keyboard.press("1");
	await page.keyboard.press("1");
	await expect(open.getByText("2 of 2 votes cast.")).toBeVisible();
	await expectAccessible();
	await open.getByRole("button", { name: "Close the vote" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Close the vote" })
		.click();
	await expect(open.getByText("2 for, 0 against, 0 abstentions")).toBeVisible();
	await page.getByRole("link", { name: "Back to the protocol" }).click();
	await expect(source(page)).toContainText(/for:/, { timeout: 15_000 });
	await expect(source(page)).not.toContainText("votes: 1/1/0");
});

/*
 * The prototype of a planned plugin (`tests/fixtures/plugins/roadmap-poll`) uses only what the SDK's package and the
 * guide of the ballots offer: people choose among dates, and the chosen one gets a protocol.
 */
test("another plugin holds a poll with options of its own, and acts on the result", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(120_000);
	await signInMember(page, "Paula Poll");
	// The person of a new account is created shortly after the first sign-in.
	await draftProtocol(page);
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:people,builtin:attendance,builtin:motions,tingbok:ballots,roadmap:poll",
	);
	expect(enabled.status(), await enabled.text()).toBe(200);
	const question = `When do we meet? ${randomUUID().slice(0, 8)}`;
	const poll = page.getByRole("article", { name: question });

	await gotoHydrated("/x/roadmap/poll");
	await page.getByRole("textbox", { name: /^Question/ }).fill(question);
	await page
		.getByRole("textbox", { name: /^Dates/ })
		.fill("2027-01-14\n2027-01-21");
	await page.getByRole("button", { name: "Start the poll" }).click();
	await poll
		.getByRole("button", { name: "Thursday, January 21, 2027" })
		.click();
	await page.getByRole("button", { name: "Cast this vote" }).click();
	await expect(poll.getByText("Your vote has been cast.")).toBeVisible();
	await expectAccessible();

	await poll.getByRole("button", { name: "End the poll" }).click();
	await poll
		.getByRole("link", { name: "Open the protocol of the chosen date" })
		.click();
	await expect(page).toHaveURL(/\/protocols\/.+-2027-01-21/);
});
