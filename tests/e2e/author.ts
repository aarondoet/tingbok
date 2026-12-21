/*
 * The author of a protocol: every new meeting type has a required `author` field (SPEC 5.2), so a
 * protocol publishes only once its front matter names one. Helpers for the journeys that publish.
 */
import { expect, type Page } from "@playwright/test";

/**
 * Adds `author: "<handle>"` as the line below the front matter's `date`, in the source editor of a
 * protocol page that is open for editing. The handle is quoted: a plain YAML scalar cannot start with `@`.
 * Waits until the room is connected before typing, and until the change is saved after it.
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
	// Retried as a whole. The line goes below the `date:` line, found by a click on it: a caret placed with
	// Control+Home and arrow keys landed below the closing fence under load, so the line was not front matter.
	await expect(async () => {
		if (inFrontMatter(await source.innerText(), line)) return;
		// A copy typed below the front matter is removed before the line is typed again.
		const misplaced = source.getByText(line, { exact: true });
		if ((await misplaced.count()) > 0) {
			await misplaced.first().click();
			await page.keyboard.press("End");
			await page.keyboard.press("Shift+Home");
			await page.keyboard.press("Backspace");
			await page.keyboard.press("Backspace");
		}
		await source
			.getByText(/^date:/)
			.first()
			.click();
		await page.keyboard.press("End");
		await page.keyboard.press("Enter");
		await page.keyboard.type(line);
		await expect
			.poll(async () => inFrontMatter(await source.innerText(), line), {
				timeout: 2_000,
			})
			.toBe(true);
	}).toPass({ timeout: 30_000 });
	await expect(saved).toBeVisible();
}

/** Whether the line lies between the opening and the closing fence of the front matter. */
function inFrontMatter(text: string, line: string): boolean {
	const lines = text.split("\n").map((each) => each.trim());
	const close = lines.indexOf("---", 1);
	const at = lines.indexOf(line);
	return lines[0] === "---" && close > 0 && at > 0 && at < close;
}
