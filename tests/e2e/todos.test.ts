import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { compileAgain } from "./author.ts";
import { draftProtocol, signInAdmin } from "./draft.ts";
import { expect, test } from "./test.ts";

/*
 * The journeys of `builtin:todos`: task lines and a todo block are written into a draft and compiled; they get
 * their numbers and show in "All todos", on their own page and beside the protocol. In the visual editor a
 * relative reminder is made explicit.
 */

const TEXT = [
	"",
	"",
	"## Old business",
	"",
	"- [ ] Paint the shed {due=2999-03-01}",
	"",
	"```todo",
	"---",
	"remind: +10h",
	"---",
	"Order the paint",
	"```",
	"",
].join("\n");

/** Writes the text at the end of the protocol's source in one edit, so that no key handler changes it. */
async function writeText(page: Page): Promise<void> {
	const source = page.getByRole("textbox", {
		name: /Protocol source text|Quelltext/,
	});
	await source.click();
	await source.press("Control+End");
	await page.keyboard.insertText(TEXT);
	await expect(source).toContainText("Order the paint");
	await expect(
		page.getByText("Connected. All changes are saved."),
	).toBeVisible();
}

test("todos of a compiled draft are listed, have a page of their own and show beside the protocol", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	// A long journey that also waits for the compile job.
	test.setTimeout(90_000);
	await signInAdmin(page, "Toni Todos");
	const path = await draftProtocol(page);
	const typeName = `Board ${path.split("/").pop()!.slice(1, 9)}`;
	await writeText(page);
	await compileAgain(page);

	// The plugins read the compiled text in a job: reload the list until it has the todo of this meeting type.
	// The database is shared by every test of the run, and "All todos" lists every type the reader may
	// see, so the row is found by its meeting type (unique to this test) and the filter is awaited.
	const main = page.getByRole("main");
	const typeButton = main.getByRole("button", { name: `${typeName}: 2` });
	const todo = main
		.getByRole("listitem")
		.filter({ hasText: "Paint the shed" })
		.filter({ hasText: `Meeting type: ${typeName}` });
	await expect(async () => {
		await gotoHydrated("/x/builtin/todos/all");
		await typeButton.click({ timeout: 2_000 });
		await expect(typeButton).toHaveAttribute("aria-pressed", "true", {
			timeout: 2_000,
		});
		await expect(todo).toBeVisible({ timeout: 2_000 });
	}).toPass({ timeout: 60_000 });
	await expect(todo.getByText("Draft", { exact: true })).toBeVisible();
	await expectAccessible();

	// The history opens beside the list.
	await todo.getByRole("button", { name: /History of T-\d+/ }).click();
	await expect(
		page.getByRole("dialog").getByText("Agenda item: Old business"),
	).toBeVisible();
	await page.keyboard.press("Escape");

	// The todo's page names every protocol it appears in.
	await todo.getByRole("link", { name: /^T-\d+$/ }).click();
	await expect(
		page.getByRole("heading", { level: 1, name: /Todo T-\d+/ }),
	).toBeVisible();
	await expect(
		page.getByRole("heading", { level: 2, name: "Where it appears" }),
	).toBeVisible();
	await expect(main.getByText("Occurrence", { exact: true })).toBeVisible();

	// It is ticked off here, outside of any protocol, and the page says who did it.
	await main.getByRole("button", { name: /^Status of T-\d+: Open/ }).click();
	await page.getByRole("menuitem", { name: "Done", exact: true }).click();
	await expect(
		page.getByRole("heading", {
			level: 2,
			name: "Changed outside of protocols",
		}),
	).toBeVisible();
	const changes = page.getByRole("region", {
		name: "Changed outside of protocols",
	});
	await expect(changes.getByText("Status: Done")).toBeVisible();
	await expect(changes.getByText(/^Toni Todos/)).toBeVisible();

	// Whoever may edit the protocols changes the rest as well.
	await main.getByRole("button", { name: "Change", exact: true }).click();
	const form = page.getByRole("dialog", { name: /^Change T-\d+$/ });
	await form.getByRole("textbox", { name: "Tags" }).fill("shed, summer");
	await expectAccessible();
	await form.getByRole("button", { name: "Save" }).click();
	await expect(form).toBeHidden();
	await expect(changes.getByText("Tags: shed, summer")).toBeVisible();
	await expectAccessible();
	await page.emulateMedia({ colorScheme: "dark" });
	await expectAccessible();
	await page.emulateMedia({ colorScheme: "light" });

	// Beside the protocol, with the carry-over for editors.
	await gotoHydrated(path);
	const details = page.getByRole("complementary", { name: "Protocol details" });
	await expect(
		details.getByRole("listitem").filter({ hasText: "Paint the shed" }),
	).toContainText("Done");
	await details
		.getByRole("button", {
			name: "Insert open todos from earlier protocols",
		})
		.click();
	await expect(
		page.getByRole("dialog").getByText(/are missing here/),
	).toBeVisible();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Cancel" })
		.click();

	// In the visual editor the relative reminder is made explicit.
	await page
		.getByRole("combobox", { name: "Layout", exact: true })
		.selectOption("visual");
	const visual = page.getByRole("textbox", { name: /visual/i });
	await expect(visual).toBeVisible();
	await expect(
		page.getByText(
			"Relative times are calculated from the moment the protocol becomes a draft, not now.",
		),
	).toBeVisible();
	await expectAccessible();
	await page.getByRole("button", { name: "Convert to explicit time" }).click();
	await expect(page.getByRole("textbox", { name: "remind" })).toHaveValue(
		/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
	);
});

for (const { locale, browser, mine, all } of [
	{ locale: "en", browser: "en-GB", mine: "My todos", all: "All todos" },
	{
		locale: "de",
		browser: "de-DE",
		mine: "Meine Aufgaben",
		all: "Alle Aufgaben",
	},
] as const) {
	test.describe(`the todo pages in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`the lists and the settings are accessible (${theme})`, async ({
				page,
				gotoHydrated,
				expectAccessible,
			}) => {
				await page.emulateMedia({ colorScheme: theme });
				const email = `todos-${randomUUID().slice(0, 8)}@example.org`;
				await upsertMockUser({ name: "Tess Todos", email, groups: ["admin"] });
				await signInAs(page, email);
				for (const [url, name] of [
					["/x/builtin/todos", mine],
					["/x/builtin/todos/all", all],
				] as const) {
					await gotoHydrated(url);
					await expect(
						page.getByRole("heading", { level: 1, name, exact: true }),
					).toBeVisible();
					await expectAccessible();
				}
				await gotoHydrated("/settings");
				await expectAccessible();
			});
		}
	});
}

test(
	"the todo lists say that they need JavaScript",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }, testInfo) => {
		test.skip(testInfo.project.name !== "no-js", "runs in the no-js project");
		await signInAdmin(page, "Nora NoScript");
		await page.goto("/x/builtin/todos");
		await expect(
			page.getByRole("heading", { level: 1, name: "My todos" }),
		).toBeVisible();
		await expect(page.locator("noscript").first()).toBeAttached();
		await expectAccessible();
	},
);
