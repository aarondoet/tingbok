import { expect, test } from "./test.ts";

test(
	"a remote form shows its Valibot issues at the controls they belong to",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		await page.goto("/test/form");
		await expectAccessible();
		await page.getByRole("textbox", { name: "Email" }).fill("board@");
		await page.getByRole("button", { name: "Save" }).click();

		const title = page.getByRole("textbox", { name: "Title (required)" });
		await expect(title).toHaveAttribute("aria-invalid", "true");
		await expect(title).toHaveAccessibleDescription("Enter a title.");
		const email = page.getByRole("textbox", { name: "Email" });
		await expect(email).toHaveAccessibleDescription(
			"Enter a valid email address.",
		);
		await expect(email).toHaveValue("board@");
		await expect(
			page.getByRole("combobox", { name: "Meeting type" }),
		).toHaveAccessibleDescription("Choose a meeting type.");
		await expect(
			page.getByRole("group", { name: "Status" }),
		).toHaveAccessibleDescription("Choose a status.");
		await expect(
			page.getByRole("combobox", { name: "Person" }),
		).toHaveAccessibleDescription("Choose a person.");
		await expect(page.getByTestId("saved")).toHaveCount(0);
		await expectAccessible();
	},
);

test("a remote form sends every control's value", async ({
	page,
	gotoHydrated,
}) => {
	await gotoHydrated("/test/form");
	await page.getByRole("textbox", { name: "Title (required)" }).fill("Budget");
	await page.getByRole("textbox", { name: "Email" }).fill("board@example.org");
	await page.getByRole("textbox", { name: "Notes" }).fill("Draft");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption("plenary");
	await page.getByRole("radio", { name: "Done" }).check();
	const person = page.getByRole("combobox", { name: "Person" });
	await person.fill("gra");
	await person.press("ArrowDown");
	await person.press("Enter");
	await expect(person).toHaveValue("Grace Hopper");
	await page.getByRole("checkbox", { name: "Notify the chair" }).check();
	await page.getByRole("switch", { name: "Public" }).check();
	await page.getByRole("button", { name: "Save" }).click();

	await expect(page.getByTestId("saved")).toHaveText(
		JSON.stringify({
			title: "Budget",
			email: "board@example.org",
			notes: "Draft",
			kind: "plenary",
			status: "done",
			person: "grace",
			notify: true,
			public: true,
		}),
	);
});
