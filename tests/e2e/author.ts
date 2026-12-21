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
	// Retried as a whole, but a line that is already there is not typed twice.
	await expect(async () => {
		if (!(await source.innerText()).includes(line)) {
			await source.click();
			await source.press("Control+Home");
			await source.press("ArrowDown");
			await source.press("End");
			await source.press("Enter");
			await source.pressSequentially(line);
		}
		await expect(source).toContainText(line, { timeout: 2_000 });
	}).toPass({ timeout: 20_000 });
	await expect(saved).toBeVisible();
}
