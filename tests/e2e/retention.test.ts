import { draftProtocol, signInAdmin } from "./draft.ts";
import { expect, test } from "./test.ts";

/*
 * The journey of `builtin:retention`: an administrator puts a protocol under a legal hold, which keeps it from
 * being deleted by hand, and lifts the hold; and turns on a rule after a look at what is due.
 */
test("a legal hold keeps a protocol, and a rule is turned on after a question", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(90_000);
	await signInAdmin(page, "Rita Retention");
	const path = await draftProtocol(page);
	const slug = path.split("/").pop()!;
	const typeName = `Board ${slug.slice(1, 9)}`;
	const date = slug.slice(-10);

	await gotoHydrated("/x/builtin/retention");
	const [year, month, day] = date.split("-");
	await page
		.locator("form")
		.filter({ hasText: "Date of the meeting" })
		.getByRole("combobox", { name: /Meeting type/ })
		.selectOption({ label: typeName });
	await page
		.getByRole("textbox", { name: /Date of the meeting/ })
		.fill(`${month}/${day}/${year}`);
	await page.getByRole("textbox", { name: /^Reason/ }).fill("A dispute");
	await page.getByRole("button", { name: "Set hold" }).click();
	const lift = page.getByRole("button", { name: `Lift the hold on ${slug}` });
	await expect(lift).toBeVisible();
	await expectAccessible();

	// Nobody can delete it now.
	await gotoHydrated(path);
	await page.getByRole("button", { name: "Delete protocol" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Delete protocol" })
		.click();
	await expect(
		page.getByText(
			"This protocol is under a legal hold and cannot be deleted.",
		),
	).toBeVisible();

	await gotoHydrated("/x/builtin/retention");
	await lift.click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Lift hold" })
		.click();
	await expect(lift).toHaveCount(0);

	// The rule has an age that no record of this suite reaches.
	const files = page.getByRole("region", { name: "Leftover files" });
	await files.getByRole("button", { name: "Add a rule" }).click();
	await files.getByRole("spinbutton", { name: /Age in days/ }).fill("36500");
	await files.getByRole("button", { name: "Save rules" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("No record is due today.");
	await dialog.getByRole("button", { name: "Turn on rules" }).click();
	await expect(page.getByText("The rules are saved.")).toBeVisible();

	// And off again, so that no other journey finds it.
	await files.getByRole("button", { name: "Remove rule 1" }).click();
	await files.getByRole("button", { name: "Save rules" }).click();
	await expect(files.getByText("No rule: everything is kept.")).toBeVisible();
});
