import { randomUUID } from "node:crypto";
import { addAuthor, startMeeting } from "../../../../tests/e2e/author.ts";
import { publishDraft, signInAdmin } from "../../../../tests/e2e/draft.ts";
import { ownAppTest } from "../../../../tests/e2e/own-app.ts";
import { expect } from "../../../../tests/e2e/test.ts";
import { startChatService } from "../../../../tests/helpers/chat-service.ts";

/*
 * An administrator creates a channel, a meeting type chooses it, and a rule of the type posts a text of its own. The
 * chat service is one on this machine, which the app may call because the operator allows it, so the app instance is
 * the test's own.
 */
const test = ownAppTest(4900, { CHAT_ALLOW_PRIVATE: "http://127.0.0.1" });

test("a channel hears of a publication and of a rule", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(300_000);
	const chat = await startChatService();
	const texts = () => chat.posted.map(({ body }) => body["text"]);
	try {
		await signInAdmin(page, "Cleo Chat");
		const enabled = await page.request.get(
			"/test/plugin-pages?active=tingbok:chat",
		);
		expect(enabled.status(), await enabled.text()).toBe(200);

		await gotoHydrated("/admin/plugins");
		const admin = page.getByRole("region", { name: "Chat channels" });
		await admin.getByRole("button", { name: "Add a channel" }).click();
		await admin.getByRole("textbox", { name: /^Name/ }).fill("Board room");
		await admin.getByRole("textbox", { name: "Address" }).fill("not a link");
		const save = admin.getByRole("button", { name: "Save channel" });
		await save.click();
		await expect(admin.getByText(/Enter a complete address/)).toBeVisible();
		await admin
			.getByRole("textbox", { name: "Address" })
			.fill(`${chat.url}/hook`);
		await save.click();
		await expect(admin.getByText("The channel was saved.")).toBeVisible();
		await admin
			.getByRole("button", { name: "Send a test message to Board room" })
			.click();
		await expect
			.poll(texts, { timeout: 30_000 })
			.toEqual([expect.stringContaining("This is a test message")]);
		await expect(async () => {
			await admin.getByRole("button", { name: "Refresh" }).click();
			await expect(admin.getByRole("cell", { name: "Sent" })).toBeVisible({
				timeout: 2_000,
			});
		}).toPass({ timeout: 30_000 });
		await expectAccessible();

		const suffix = randomUUID().slice(0, 8);
		const shortName = `c${suffix}`;
		await page.goto("/meeting-types/new");
		await page
			.getByRole("textbox", { name: "Name (required)", exact: true })
			.fill(`Board ${suffix}`);
		await page
			.getByRole("textbox", { name: "Short name (required)", exact: true })
			.fill(shortName);
		await page.getByRole("button", { name: "Create meeting type" }).click();
		await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
		const typePath = new URL(page.url()).pathname;
		await gotoHydrated(typePath);
		await page.getByRole("button", { name: "Add a chat channel" }).click();
		await expect(
			page.getByRole("combobox", { name: "Channel 1" }),
		).toBeFocused();
		await page.getByRole("button", { name: "Save settings" }).click();
		await expect(page.getByText("The chat channels were saved.")).toBeVisible();

		const rules = page.getByRole("region", { name: "Rules", exact: true });
		await rules.getByRole("button", { name: "Add a rule" }).click();
		await rules
			.getByRole("combobox", { name: "When it runs (required)", exact: true })
			.selectOption("after-publish");
		await rules
			.getByRole("textbox", { name: "Offset in minutes", exact: true })
			.fill("0");
		await rules
			.getByRole("combobox", { name: "Action (required)", exact: true })
			.selectOption({ label: "Send a chat message" });
		await rules
			.getByRole("combobox", { name: /^Channel/ })
			.selectOption({ label: "Board room" });
		await rules
			.getByRole("textbox", { name: "Text", exact: true })
			.fill("The minutes can be printed.");
		await rules.getByRole("button", { name: "Save rules" }).click();
		await expect(rules.getByRole("status")).toHaveText("Rules saved.");
		await expectAccessible();

		// Only a recent meeting is announced.
		const date = Temporal.Now.plainDateISO().toString();
		await page.goto("/protocols/new");
		await page
			.getByRole("combobox", { name: "Meeting type" })
			.selectOption(typePath.split("/").pop()!);
		await page.getByRole("textbox", { name: "Date" }).fill(date);
		await page.getByRole("button", { name: "Create protocol" }).click();
		const path = `/protocols/${shortName}-${date}`;
		await expect(page).toHaveURL(new RegExp(`${path}$`));
		await startMeeting(page);
		await addAuthor(page);
		await page.getByRole("button", { name: "Compile draft" }).click();
		await expect(
			page.getByText("Draft", { exact: true }).first(),
		).toBeVisible();
		await publishDraft(page);

		const message = (text: string) =>
			expect.stringMatching(
				new RegExp(`^Board ${suffix}, .*: ${text}\nhttp://.*${path}$`),
			);
		await expect
			.poll(() => texts().slice(1).toSorted(), { timeout: 60_000 })
			.toEqual([
				message("The minutes can be printed\\."),
				message("The protocol has been published\\."),
			]);
	} finally {
		await chat.close();
	}
});
