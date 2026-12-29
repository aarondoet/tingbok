import { randomUUID } from "node:crypto";
import {
	DATE,
	publishDraft,
	signInAdmin,
} from "../../../../tests/e2e/draft.ts";
import { compileAgain } from "../../../../tests/e2e/author.ts";
import { ownAppTest } from "../../../../tests/e2e/own-app.ts";
import { addType, compileMinutes } from "../../../../tests/e2e/signing.ts";
import { expect } from "../../../../tests/e2e/test.ts";
import { startAiService } from "../../../../tests/helpers/ai-service.ts";
import { toneWav } from "../../../../tests/helpers/tone.ts";

/*
 * An administrator sets up a service and the notice, a meeting type allows it, and an editor uploads a recording,
 * reads the transcript and accepts a suggested text. The protocol can be published once somebody has checked the text.
 * The service is one on this machine, which the app may call because the operator allows it, so the app instance is
 * the test's own.
 */
const test = ownAppTest(5110, { AI_ASSIST_ALLOW_PRIVATE: "http://127.0.0.1" });
const NOTICE = "Recordings go to a machine in our own building.";

test("a recording becomes a transcript and a checked text of the minutes", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(300_000);
	const ai = await startAiService();
	ai.hear = () => ({
		text: "",
		segments: [
			{ start: 0, text: `Good evening everybody. ${"We wait. ".repeat(30)}` },
			{ start: 1, text: "Now to the budget: we buy ten chairs." },
		],
	});
	ai.write = (prompt) =>
		prompt.includes('"starts"')
			? '{"starts":[{"item":1,"passage":2}]}'
			: "The group buys ten chairs (see chairs@example.org).";
	try {
		await signInAdmin(page, "Ada Assist");
		const enabled = await page.request.get(
			"/test/plugin-pages?active=tingbok:ai-assist",
		);
		expect(enabled.status(), await enabled.text()).toBe(200);

		// The administrators write the notice and add the service.
		await gotoHydrated("/admin/plugins");
		const settings = page.getByRole("region", {
			name: "AI assistant",
			exact: true,
		});
		await settings.getByLabel(/^Notice about data protection/).fill(NOTICE);
		await settings.getByRole("button", { name: "Save settings" }).click();
		await expect(settings.getByText("The settings were saved.")).toBeVisible();
		const admin = page.getByRole("region", { name: "AI services" });
		await admin.getByRole("button", { name: "Add a service" }).click();
		const fill = (name: RegExp, value: string) =>
			admin.getByLabel(name).fill(value);
		await fill(/^Name/, "Our machine");
		await fill(/^Address/, ai.url);
		await fill(/^Model for texts/, "writer");
		await fill(/^Model for recordings/, "listener");
		await admin
			.getByRole("checkbox", { name: /^This service may get internal content/ })
			.check();
		await expectAccessible();
		await admin.getByRole("button", { name: "Save", exact: true }).click();
		await expect(admin.getByText("The service was saved.")).toBeVisible();
		await admin.getByRole("button", { name: "Test “Our machine”" }).click();
		await expect(
			admin.getByText("“Our machine” answers with every model."),
		).toBeVisible();

		// The meeting type allows it.
		const suffix = randomUUID().slice(0, 8);
		const shortName = `i${suffix}`;
		const typeId = await addType(page, `Board ${suffix}`, shortName);
		await gotoHydrated(`/meeting-types/${typeId}`);
		const section = page.getByRole("group", {
			name: "AI assistant",
			exact: true,
		});
		await section
			.getByRole("combobox", { name: /^Service for suggested texts/ })
			.selectOption({ label: "Our machine" });
		await section
			.getByRole("checkbox", {
				name: /^This service may also get internal content/,
			})
			.check();
		await section
			.getByRole("combobox", { name: /^Service for recordings/ })
			.selectOption({ label: "Our machine" });
		await page.getByRole("button", { name: "Save settings" }).click();
		await expect(
			section.getByText("The settings of the AI assistant were saved."),
		).toBeVisible();
		await expectAccessible();

		// An editor uploads the recording of the meeting.
		await compileMinutes(page, typeId);
		await gotoHydrated(`/protocols/${shortName}-${DATE}`);
		const source = page.getByRole("textbox", { name: /Protocol source text/ });
		await source.click();
		await page.keyboard.press("Control+End");
		await page.keyboard.insertText("\n\n## Budget\n\n");
		const panel = page.getByRole("region", {
			name: "AI assistant",
			exact: true,
		});
		await expect(async () => {
			await page.reload();
			await expect(
				panel.getByRole("region", { name: "Budget", exact: true }),
			).toBeVisible({ timeout: 5_000 });
		}).toPass({ timeout: 60_000 });
		await panel.getByLabel("Recording of the meeting").setInputFiles({
			name: "meeting.wav",
			mimeType: "audio/wav",
			buffer: Buffer.from(toneWav(2)),
		});
		await expect(panel.getByText(NOTICE)).toBeVisible();
		await panel
			.getByRole("checkbox", { name: /^Everybody who was present/ })
			.check();
		await expectAccessible();
		await panel.getByRole("button", { name: "Upload and transcribe" }).click();
		await expect(panel.getByText(/The recording was uploaded/)).toBeVisible();
		await expect(
			panel.getByText("Transcribed. The recording was deleted."),
		).toBeVisible({ timeout: 60_000 });
		const [heard] = ai.asked.filter(
			({ kind, ...asked }) =>
				kind === "hear" && "type" in asked && asked.type !== "audio/wav",
		);
		expect(heard, "the browser compressed the recording").toBeDefined();

		// The suggested text comes from what was said about the item.
		const item = panel.getByRole("region", { name: "Budget", exact: true });
		await expect(item.getByText("What was said")).toBeVisible({
			timeout: 60_000,
		});
		await item.getByText("What was said").click();
		await expect(item.getByRole("listitem")).toContainText("we buy ten chairs");
		await item.getByRole("button", { name: /^Suggest a text/ }).click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: "I have read this" })
			.click();
		await expect(item.getByText(/The group buys ten chairs/)).toBeVisible({
			timeout: 60_000,
		});
		await expectAccessible();
		await item.getByRole("button", { name: /^Put into the protocol/ }).click();
		await expect(panel.getByText(/The text is in the protocol/)).toBeVisible();

		// Nobody has checked it, so it cannot be published.
		const preview = page.getByRole("region", { name: /^Preview/ });
		const marked = preview.getByRole("region", {
			name: "Written by AI, not checked yet",
		});
		await expect(marked).toContainText("chairs@example.org");
		await expectAccessible();
		await page.getByRole("button", { name: "Publish…" }).click();
		await expect(page.getByRole("dialog")).toContainText(
			"This text was written by AI.",
		);
		await page.keyboard.press("Escape");

		await preview.getByRole("button", { name: "Checked", exact: true }).click();
		await expect(marked).toBeHidden();
		await expect(preview.getByText(/The group buys ten chairs/)).toBeVisible();
		await compileAgain(page);
		await publishDraft(page);

		// The transcript is gone, and the minutes hold the text.
		await gotoHydrated(`/protocols/${shortName}-${DATE}`);
		await expect(page.getByText(/The group buys ten chairs/)).toBeVisible();
		await expect(page.getByText("What was said")).toBeHidden();
	} finally {
		await ai.close();
	}
});
