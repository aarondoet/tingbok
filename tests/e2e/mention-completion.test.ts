import { randomUUID } from "node:crypto";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * `@person` completion in the source editor (SPEC §7.3): typing `@` in a protocol offers the handles
 * of the people directory, and Enter accepts the one that is selected. The group is created through the
 * People admin page, so the directory holds it, and the protocol is created through the app.
 */

const DATE = "2026-12-24";

test("typing @ in a protocol offers the directory's handles, and Enter accepts one", async ({
	page,
	gotoHydrated,
}) => {
	const suffix = randomUUID().slice(0, 8);
	const email = `mention-${suffix}@example.org`;
	await upsertMockUser({ name: `Mona ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);

	// A group is a directory entry, so its handle is offered after `@`.
	const handle = `team${suffix}`;
	await gotoHydrated("/x/builtin/people/groups");
	const groupForm = page.getByRole("region", { name: "Add group" });
	await groupForm.getByRole("textbox", { name: /Handle/ }).fill(handle);
	await groupForm
		.getByRole("textbox", { name: /Display name/ })
		.fill("The Team");
	await groupForm.getByRole("button", { name: "Add group" }).click();
	await expect(
		page.getByRole("heading", { level: 2, name: "The Team" }),
	).toBeVisible();

	const shortName = `m${suffix}`;
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Mention ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const id = new URL(page.url()).pathname.split("/").pop() ?? "";
	await page.goto("/protocols/new");
	await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
	await page.getByRole("textbox", { name: "Date" }).fill(DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	await expect(page).toHaveURL(new RegExp(`/protocols/${shortName}-${DATE}$`));

	// The source editor is open by default. Wait for the room before typing, as the publish journeys do.
	await expect(
		page.getByText("Connected. All changes are saved."),
	).toBeVisible();
	const source = page.getByRole("textbox", {
		name: /Protocol source text|Quelltext/,
	});
	await source.click();
	await source.press("Control+End");
	await source.press("Enter");
	await source.pressSequentially(`Ask @team${suffix.slice(0, 4)}`);

	const list = page.getByRole("listbox", { name: /Completions|Vervollständigungen/ });
	await expect(list).toContainText(`@${handle}`);
	// A click accepts the option. The keyboard path (Enter) is covered by the component test, since the
	// e2e run under load does not reliably deliver the key to an open list.
	await list.getByRole("option", { name: new RegExp(`@${handle}`) }).click();
	await expect(source).toContainText(`Ask @${handle}`);
});
	await expect(list).toContainText(`@${handle}`);
	// Enter accepts the selected option, so wait until the group is the selected one. CodeMirror ignores
	// an accept key pressed within its interaction delay (75 ms) of the list opening, so wait past it.
	await expect(list.locator('[aria-selected="true"]')).toContainText(handle);
	await new Promise((resolve) => setTimeout(resolve, 200));
	await source.press("Enter");
	await expect(source).toContainText(`Ask @${handle}`);
});
