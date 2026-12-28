import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { addAuthor, startMeeting } from "./author.ts";
import { expect, test } from "./test.ts";
import { signInAdmin } from "./draft.ts";

/*
 * The meetings journeys of `builtin:meetings`: an administrator sets up the meetings of a type in its form
 * and writes a meeting block into a draft, the type plans the next meeting at each compile, and the sidebar of the draft and the dashboard list that meeting.
 * The date is far in the future, so the journey does not depend on when the suite runs.
 */

const MEETING_DATE = "2999-03-01 18:00";
const PROTOCOL_DATE = "2026-12-24";
const MEETING_URL = "https://meet.example.org/board";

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
	// The planned protocol waits for the compile's job, which queues behind those of the other journeys.
	test.setTimeout(90_000);
	await signInAdmin(page, "Mira Meetings");
	const { id, shortName } = await createType(page);

	// The type plans the next meeting at each compile of a draft, and its meetings go to a group without members: a
	// public type's audience is everyone, which the calendar writes per user, and the users of a shared test
	// database pile up. The calendar events themselves are tested in the integration tests.
	await gotoHydrated(`/meeting-types/${id}`);
	const settings = page.getByRole("group", { name: "Meetings", exact: true });
	await settings
		.getByRole("checkbox", {
			name: "Plan the next meeting at each compile of a draft",
		})
		.check();
	await settings
		.getByRole("textbox", { name: "Default online meeting URL" })
		.fill(MEETING_URL);
	await settings
		.getByRole("combobox", { name: "Calendar audience" })
		.selectOption("groups");
	const groups = settings.getByRole("combobox", { name: "Calendar groups" });
	await groups.fill(`nobody-${shortName}`);
	await page
		.getByRole("option", { name: new RegExp(`nobody-${shortName}`) })
		.click();
	await expectAccessible();
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(
		settings.getByText("The meeting settings were saved."),
	).toBeVisible();

	// What was saved is there again after a reload; a link that is not allowed is refused at its field.
	await gotoHydrated(`/meeting-types/${id}`);
	const url = settings.getByRole("textbox", {
		name: "Default online meeting URL",
	});
	await expect(url).toHaveValue(MEETING_URL);
	await expect(
		settings.getByRole("button", { name: new RegExp(`nobody-${shortName}`) }),
	).toBeVisible();
	await url.fill("http://meet.example.org");
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(
		settings.getByText(/The meeting settings were not saved/),
	).toBeVisible();

	// A draft with a meeting block, compiled: the block gets its number and the planned protocol is created.
	await page.goto("/protocols/new");
	await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
	await page.getByRole("textbox", { name: "Date" }).fill(PROTOCOL_DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const path = `/protocols/${shortName}-${PROTOCOL_DATE}`;
	await expect(page).toHaveURL(new RegExp(`${path}$`));
	await startMeeting(page);
	await addAuthor(page);
	await typeMeetingBlock(page);
	// The block must reach the server before the compile, which reads the saved text. Each keystroke is a change of its
	// own, so a busy machine takes several seconds.
	await expect(page.getByText("Connected. All changes are saved.")).toBeVisible(
		{ timeout: 30_000 },
	);
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();

	// The plugins read the compiled text in a job, and the planned protocol follows it: reload the draft until the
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
	await expect(
		details.getByRole("link", { name: "Join online" }),
	).toHaveAttribute("href", MEETING_URL);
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

test("an editor approves the minutes of a published protocol, and the badge says so on the protocol page and the public page", async ({
	page,
	browser,
	baseURL,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Alma Approval");
	const { id, shortName } = await createType(page);
	await page.getByRole("checkbox", { name: "Read without signing in" }).check();
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(page.getByText("The settings are saved.")).toBeVisible();

	// A published protocol of the type.
	await page.goto("/protocols/new");
	await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
	await page.getByRole("textbox", { name: "Date" }).fill(PROTOCOL_DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const slug = `${shortName}-${PROTOCOL_DATE}`;
	const path = `/protocols/${slug}`;
	await expect(page).toHaveURL(new RegExp(`${path}$`));
	await startMeeting(page);
	await addAuthor(page);
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
	await page.getByRole("button", { name: "Publish…" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Publish protocol" })
		.click();
	await expect(
		page.getByText("This protocol is published and cannot be edited."),
	).toBeVisible();

	// Not approved yet: the badge says so, and the panel below the text sets the approval.
	await gotoHydrated(path);
	const badges = page.getByRole("list", { name: "Status" });
	await expect(badges.getByText("Minutes not yet approved")).toBeVisible();
	const panel = page.getByRole("region", { name: "Approval of the minutes" });
	await panel.getByRole("radio", { name: "At a meeting" }).check();
	await panel
		.getByRole("textbox", { name: /Date of the approval/ })
		.fill("2027-01-05");
	await panel
		.getByRole("textbox", { name: /Date of the approval/ })
		.press("Tab");
	await panel.getByRole("button", { name: "Save approval" }).click();
	await expect(panel.getByText("The approval was saved.")).toBeVisible();
	await expectAccessible();

	// The badge is rendered on the server: after a reload, and on the public page without JavaScript.
	await gotoHydrated(path);
	await expect(badges.getByText(/Minutes approved on/)).toBeVisible();
	const visitor = await browser.newContext({
		baseURL,
		javaScriptEnabled: false,
	});
	const anonymous = await visitor.newPage();
	await anonymous.goto(`/p/${shortName}/${slug}`);
	await expect(
		anonymous
			.getByRole("list", { name: "Status" })
			.getByText(/Minutes approved on/),
	).toBeVisible();
	await visitor.close();
});
