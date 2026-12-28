/*
 * The author of a protocol: every new meeting type has a required `author` field (SPEC 5.2), so a
 * protocol publishes only once its front matter names one. Helpers for the journeys that publish: the start of
 * the meeting, which comes first, and the author.
 */
import { expect, type Page } from "@playwright/test";

/**
 * Starts the meeting of the planned protocol the page shows, and returns once the page shows the new status.
 * Starting is a form that loads the page again and mounts the editor anew. Without the wait, keys typed meanwhile
 * are lost, and a reload before the server has stored the start shows the planned protocol, for good.
 */
export async function startMeeting(page: Page): Promise<void> {
	await page.getByRole("button", { name: "Start meeting" }).click();
	await expect(
		page.getByText("In progress", { exact: true }).first(),
	).toBeVisible();
}

/**
 * Compiles the draft the page shows once more, and returns once the server has done it. The page may look the same
 * afterwards, and a test that leaves it earlier cancels the request.
 */
export async function compileAgain(page: Page): Promise<void> {
	const compiled = page.waitForResponse(
		(response) =>
			response.request().method() === "POST" &&
			new URL(response.url()).pathname.endsWith("/compile"),
	);
	await page.getByRole("button", { name: "Compile draft" }).click();
	expect((await compiled).ok()).toBe(true);
}

/**
 * Adds `author: "<handle>"` as the line below the front matter's `date`, in the source editor of a
 * protocol page that is open for editing. The handle is quoted: a plain YAML scalar cannot start with `@`.
 * Returns once the line is stored: the page is reloaded after the save and the line is still there.
 */
export async function addAuthor(page: Page, handle = "@Pete"): Promise<void> {
	const saved = page.getByText("Connected. All changes are saved.");
	// The editor takes keys only once the page has hydrated; typing earlier loses them (seen under load).
	await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
	await expect(saved).toBeVisible();
	const source = page.getByRole("textbox", {
		name: /Protocol source text|Quelltext/,
	});
	const line = `author: "${handle}"`;
	// Retried as a whole. Under load key events were dropped before the editor rendered them (a trace showed
	// nothing typed for two seconds, then a partial line), so the line is typed as one text insertion, and only
	// once the source has the focus. Every `author:` line is removed first, whatever its text: two author keys
	// in the front matter are invalid YAML. The line goes below the `date:` line, found by a click on it, not by
	// a caret placed with Control+Home. Its line break belongs to the insertion: an Enter of its own was dropped
	// under load, which glued the line to the date. Completions (block names, `#` and `@` mentions) may open;
	// Escape closes them.
	await expect(async () => {
		if (!inFrontMatter(await source.innerText(), line)) {
			await page.keyboard.press("Escape");
			for (let attempt = 0; attempt < 5; attempt++) {
				const stale = source.getByText(/^author:/);
				if ((await stale.count()) === 0) break;
				await stale.first().click();
				await page.keyboard.press("Escape");
				await page.keyboard.press("End");
				await page.keyboard.press("Shift+Home");
				await page.keyboard.press("Backspace");
				await page.keyboard.press("Backspace");
			}
			const date = source.getByText(/^date:/).first();
			await date.click();
			await expect(source).toBeFocused({ timeout: 2_000 });
			await page.keyboard.press("Escape");
			await page.keyboard.press("End");
			const glued = /author:.*$/.exec(await date.innerText())?.[0] ?? "";
			for (let left = glued.length; left > 0; left--) {
				await page.keyboard.press("Backspace");
			}
			await page.keyboard.insertText(`\n${line}`);
			await page.keyboard.press("Escape");
			await expect
				.poll(async () => inFrontMatter(await source.innerText(), line), {
					timeout: 3_000,
				})
				.toBe(true);
		}
		// Typed is not stored: the status can still show an earlier save. The line counts once a reload of the
		// page shows it, so the publish that follows reads the stored text.
		await expect(saved).toBeVisible();
		await page.reload();
		await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
		await expect
			.poll(async () => (await source.innerText()).includes("date:"))
			.toBe(true);
		if (!inFrontMatter(await source.innerText(), line)) {
			throw new Error(`The author line was not stored: ${line}`);
		}
	}).toPass({ timeout: 40_000 });
	await expect(saved).toBeVisible();
}

/**
 * Whether the front matter (between its opening and closing fence) holds exactly one `author:` key, and it is
 * the line.
 */
function inFrontMatter(text: string, line: string): boolean {
	const lines = text.split("\n").map((each) => each.trim());
	const close = lines.indexOf("---", 1);
	if (lines[0] !== "---" || close <= 0) return false;
	const front = lines.slice(1, close);
	// Also one glued to the end of another line, which is no key but breaks the front matter.
	const keys = front.filter((each) => each.includes("author:"));
	return keys.length === 1 && keys[0] === line;
}
