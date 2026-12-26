import { randomUUID } from "node:crypto";
import { signInAdmin } from "./draft.ts";
import { expect, test } from "./test.ts";

/*
 * The per-type settings of the attendance, todos, mail and search plugins, in their sections of the meeting type
 * form: one Save stores them all, and they are there again after a reload.
 */
test("the settings of the plugins are saved with the meeting type", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.slow();
	const suffix = randomUUID().slice(0, 8);
	await signInAdmin(page, `type-settings-${suffix}`);
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Board ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`s${suffix}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const path = new URL(page.url()).pathname;
	await gotoHydrated(path);

	const section = (name: string) =>
		page.getByRole("group", { name, exact: true });
	const attendance = section("Attendance");
	const todos = section("Todo reminders");
	const mail = section("Mail");
	const search = section("Search");
	const save = page.getByRole("button", { name: "Save settings" });

	await attendance
		.getByRole("textbox", { name: "Proxies per attendee" })
		.fill("1");
	await attendance.getByRole("textbox", { name: /numerator/ }).fill("1");
	await todos
		.getByRole("combobox", { name: "Days before the due date" })
		.selectOption("own");
	await todos
		.getByRole("textbox", { name: "Own days before the due date" })
		.fill("7, 1");
	await mail.getByRole("button", { name: "Add recipient" }).click();
	await mail.getByRole("textbox", { name: /^Recipient 1/ }).fill("nobody");
	await search
		.getByRole("combobox", { name: "Text-search language" })
		.selectOption("german");
	await expectAccessible();

	// What is wrong is refused by its own section; the others are saved.
	await save.click();
	await expect(attendance.getByText(/were not saved/)).toBeVisible();
	await expect(mail.getByText(/were not saved/)).toBeVisible();
	await expect(todos.getByText("The todo settings were saved.")).toBeVisible();
	await expect(
		search.getByText("The search settings were saved."),
	).toBeVisible();
	await expectAccessible();

	await attendance.getByRole("textbox", { name: /denominator/ }).fill("2");
	await mail
		.getByRole("textbox", { name: /^Recipient 1/ })
		.fill(`@nobody-${suffix}`);
	const english = mail.getByRole("group", { name: "English", exact: true });
	await english
		.getByRole("textbox", { name: "Subject" })
		.fill("Minutes: {{ protocol.title }}");
	const body = english.getByRole("textbox", { name: "Body" });
	await body.fill("{% if access %}See the PDF.");
	await save.click();
	await expect(body).toHaveAccessibleDescription(
		/The template has an error: .*not closed/,
	);
	await expect(mail.getByText(/were not saved/)).toBeVisible();
	await body.fill("See the PDF.");
	await save.click();
	await expect(
		attendance.getByText("The attendance settings were saved."),
	).toBeVisible();
	await expect(mail.getByText("The mail settings were saved.")).toBeVisible();
	await expect(
		mail.getByText(new RegExp(`nobody-${suffix}.*is unknown`)),
	).toBeVisible();

	await gotoHydrated(path);
	await expect(
		attendance.getByRole("textbox", { name: "Proxies per attendee" }),
	).toHaveValue("1");
	await expect(
		attendance.getByRole("textbox", { name: /denominator/ }),
	).toHaveValue("2");
	await expect(
		todos.getByRole("textbox", { name: "Own days before the due date" }),
	).toHaveValue("7, 1");
	await expect(mail.getByRole("textbox", { name: /^Recipient 1/ })).toHaveValue(
		`@nobody-${suffix}`,
	);
	await expect(
		search.getByRole("combobox", { name: "Text-search language" }),
	).toHaveValue("german");
});
