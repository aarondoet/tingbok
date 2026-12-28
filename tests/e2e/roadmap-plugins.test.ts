import { createHmac, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { Temporal } from "#lib/time/temporal.ts";
import { startMeeting } from "./author.ts";
import { publishDraft, signInAdmin } from "./draft.ts";
import { ownAppTest } from "./own-app.ts";
import { expect } from "./test.ts";

/*
 * Prototypes of planned plugins (`tests/fixtures/plugins/roadmap-*`), which use only what the SDK's package offers:
 * an import of minutes with their attachments, a chat that adds todos and hears of published protocols, and
 * suggestions in the editor. They show that such plugins need no change of the app. The app instance is the test's
 * own, because it runs these plugins and may reach the services on this machine.
 */

const test = ownAppTest(4800, {
	ROADMAP_CHAT_ALLOW_PRIVATE: "http://127.0.0.1",
	ROADMAP_SUGGEST_ALLOW_PRIVATE: "http://127.0.0.1",
});
test.use({ actionTimeout: 15_000 });
test.describe.configure({ mode: "serial" });

/** The service on the other side: it keeps what it is sent, and answers with a summary. */
let service: Server;
const received: Record<string, unknown>[] = [];
test.beforeAll(async () => {
	service = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => (body += chunk));
		request.on("end", () => {
			received.push(JSON.parse(body) as Record<string, unknown>);
			response.setHeader("content-type", "application/json");
			response.end(JSON.stringify({ summary: "The budget was discussed. " }));
		});
	});
	await new Promise<void>((done) => service.listen(0, "127.0.0.1", done));
});
test.afterAll(() => {
	service.close();
});
const serviceUrl = () =>
	`http://127.0.0.1:${(service.address() as AddressInfo).port}/hook`;

async function enable(page: Page) {
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:people,builtin:todos,roadmap:import,roadmap:chat,roadmap:suggest",
	);
	expect(enabled.status(), await enabled.text()).toBe(200);
}

/** Creates a meeting type that members can edit, and gives its short name. */
async function createType(page: Page, name: string): Promise<string> {
	const shortName = `r${randomUUID().slice(0, 8)}`;
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(name);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	return shortName;
}

/** Imports the minutes of a meeting and a transcript. */
async function importMinutes(
	page: Page,
	gotoHydrated: (url: string) => Promise<void>,
	type: string,
	date = "2026-03-05",
) {
	await gotoHydrated("/x/roadmap/import");
	await page.getByRole("combobox", { name: "Meeting type" }).selectOption(type);
	await page.getByLabel("The Markdown file and its attachments").setInputFiles([
		{
			name: "minutes.md",
			mimeType: "text/markdown",
			buffer: Buffer.from(
				`---\ndate: ${date}\nauthor: "@Pete"\n---\n\n## Budget\n\nThe numbers are fine.\n`,
			),
		},
		{
			name: "transcript.txt",
			mimeType: "text/plain",
			buffer: Buffer.from("Pete: Let us talk about the budget."),
		},
	]);
	await page.getByRole("button", { name: "Import", exact: true }).click();
	await expect(page.getByText("The minutes were imported.")).toBeVisible();
}

test("a file with minutes becomes a protocol with its text and attachments, once", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(120_000);
	await signInAdmin(page, "import");
	await enable(page);
	const name = `Import ${randomUUID().slice(0, 8)}`;
	const shortName = await createType(page, name);
	await importMinutes(page, gotoHydrated, name);
	await expectAccessible();
	await page.getByRole("button", { name: "Import", exact: true }).click();
	await expect(
		page.getByText("These minutes were imported before."),
	).toBeVisible();
	await page.getByRole("link", { name: "Open the protocol" }).click();
	await expect(page).toHaveURL(new RegExp(`${shortName}-2026-03-05$`));
	await page.getByRole("button", { name: "Expand all" }).click();
	await expect(page.getByText("The numbers are fine.").first()).toBeVisible();
	await expect(page.getByText("transcript.txt").first()).toBeVisible();
});

test("a signed command in the chat adds a todo, and an unsigned one is refused", async ({
	page,
	gotoHydrated,
	ownApp,
}) => {
	test.setTimeout(240_000);
	await signInAdmin(page, "chat");
	await enable(page);
	const name = `Chat ${randomUUID().slice(0, 8)}`;
	const shortName = await createType(page, name);
	// The todo goes into the next protocol that can still be edited.
	const date = Temporal.Now.plainDateISO().add({ days: 7 }).toString();
	await importMinutes(page, gotoHydrated, name, date);

	await gotoHydrated("/admin/plugins");
	const settings = page.getByRole("region", { name: "Chat", exact: true });
	await settings.getByLabel("Signing secret of the chat").fill("s3cret");
	await settings
		.getByLabel("Address for messages to the chat")
		.fill(serviceUrl());
	await settings.getByRole("button", { name: /^Add/ }).click();
	await settings.getByLabel("Channel in the chat").fill("board");
	await settings.getByLabel("Short name of the meeting type").fill(shortName);
	await settings.getByRole("button", { name: /^Save/ }).click();
	await expect(settings.getByRole("status")).toBeVisible();

	const send = async (channel: string, secret = "s3cret") => {
		const body = new URLSearchParams({
			channel_name: channel,
			text: "Call the bank",
		}).toString();
		const time = String(
			Math.floor(Temporal.Now.instant().epochMilliseconds / 1000),
		);
		const signature = createHmac("sha256", secret)
			.update(`v0:${time}:${body}`)
			.digest("hex");
		// As the chat's servers send it: no cookies and no `Origin`.
		return fetch(`${ownApp}/api/v1/plugins/roadmap/chat/commands`, {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				"x-slack-request-timestamp": time,
				"x-slack-signature": `v0=${signature}`,
			},
			body,
		});
	};
	expect((await send("board", "wrong")).status).toBe(401);
	expect(await (await send("elsewhere")).json()).toMatchObject({
		text: "No meeting type belongs to this channel.",
	});
	const answer = (await (await send("board")).json()) as { text: string };
	expect(answer.text).toMatch(/^Noted as T-\d+\.$/);
	await gotoHydrated(`/protocols/${shortName}-${date}`);
	await page.getByRole("button", { name: "Expand all" }).click();
	await expect(page.getByText("Call the bank").first()).toBeVisible();

	// The chat hears of the published protocol, by its link alone.
	await startMeeting(page);
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
	await publishDraft(page);
	// Either of the two instances may run the job, and here each has an address of its own.
	const announcement = new RegExp(
		`^A protocol was published: http://.*/protocols/${shortName}-${date}$`,
	);
	await expect
		.poll(() => received, { timeout: 30_000 })
		.toContainEqual({ text: expect.stringMatching(announcement) });
});

test("the editor suggests a summary of an attached transcript, and Tab takes it", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(120_000);
	await signInAdmin(page, "suggest");
	await enable(page);
	const name = `Suggest ${randomUUID().slice(0, 8)}`;
	const shortName = await createType(page, name);
	await importMinutes(page, gotoHydrated, name);

	await gotoHydrated("/admin/plugins");
	const settings = page.getByRole("region", {
		name: "Suggestions",
		exact: true,
	});
	await settings
		.getByLabel("Address of the service that writes summaries")
		.fill(serviceUrl());
	await settings.getByRole("button", { name: /^Save/ }).click();
	await expect(settings.getByRole("status")).toBeVisible();

	await gotoHydrated(`/protocols/${shortName}-2026-03-05`);
	await page
		.getByRole("combobox", { name: "Layout" })
		.selectOption("Visual and source editors");
	await page
		.getByRole("group", { name: "Panes and layout" })
		.getByRole("button", { name: "Expand all" })
		.click();
	const visual = page.getByRole("textbox", { name: /visual view/ });
	await visual.getByText("The numbers are fine.").click();
	const suggestion = page.locator("[data-suggestion]");
	const ask = page.getByRole("button", { name: "Suggest a summary" });
	await ask.click();
	await expect(suggestion).toHaveText("The budget was discussed.");
	expect(received.at(-1)).toEqual({
		transcript: "Pete: Let us talk about the budget.",
	});
	await expectAccessible();
	await page.keyboard.press("Escape");
	await expect(suggestion).toHaveCount(0);
	const source = page.getByRole("textbox", { name: /Protocol source text/ });
	await expect(source).not.toContainText("The budget was discussed.");

	await ask.click();
	await expect(suggestion).toBeVisible();
	await page.keyboard.press("Tab");
	await expect(suggestion).toHaveCount(0);
	await expect(source).toContainText("The budget was discussed.");
});
