import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The protocol journeys: an administrator creates a meeting type and a protocol of it, finds the
 * protocol in the filtered list, and the filters that match nothing say so. The journeys use only
 * plain forms, so they also pass with JavaScript disabled (the `no-js` project). Every test has its
 * own names and short names, so the shared database never makes tests depend on each other.
 */

const DATE = "2026-12-24";

/** Signs `page` in as an administrator of its own. */
async function signInAdmin(page: Page, name: string) {
	const suffix = randomUUID().slice(0, 8);
	const email = `${name}-${suffix}@example.org`;
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

/** Creates a meeting type through its plain form; returns its id and its short name. */
async function createType(page: Page, suffix: string) {
	const shortName = `p${suffix}`;
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Board ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const id = new URL(page.url()).pathname.split("/").pop() ?? "";
	return { id, shortName };
}

test(
	"an administrator creates a protocol of a meeting type and finds it in the filtered list",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		await signInAdmin(page, "Pia Protocols");
		const suffix = randomUUID().slice(0, 8);
		const { id, shortName } = await createType(page, suffix);
		const slug = `${shortName}-${DATE}`;

		// The protocol is created from the type and the date, and opens on its own page.
		await page.goto("/protocols/new");
		await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
		await page.getByRole("textbox", { name: "Date" }).fill(DATE);
		await page.getByRole("button", { name: "Create protocol" }).click();
		await expect(page).toHaveURL(new RegExp(`/protocols/${slug}$`));
		await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();

		// The list, filtered to the type and to the status it has, shows the protocol.
		await page.goto("/protocols");
		await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
		await page
			.getByRole("combobox", { name: "Status" })
			.selectOption("planned");
		await page.getByRole("button", { name: "Show protocols" }).click();
		await expect(page).toHaveURL(/status=planned/);
		// The link opens the protocol's page (the href may be relative, so the link is followed).
		await page.getByRole("link", { name: slug }).click();
		await expect(page).toHaveURL(new RegExp(`/protocols/${slug}$`));
		await page.goBack();
		await expect(page.getByRole("row").nth(1)).toContainText("Planned");
		await expectAccessible();

		// A status the protocol does not have matches nothing, and the page says so.
		await page
			.getByRole("combobox", { name: "Status" })
			.selectOption("published");
		await page.getByRole("button", { name: "Show protocols" }).click();
		await expect(
			page.getByText("No protocols match these filters."),
		).toBeVisible();
	},
);

test(
	"the PDF of a protocol is a plain link that downloads a PDF",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		await signInAdmin(page, "Pdf Paula");
		const suffix = randomUUID().slice(0, 8);
		const { id, shortName } = await createType(page, suffix);
		await page.goto("/protocols/new");
		await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
		await page.getByRole("textbox", { name: "Date" }).fill(DATE);
		await page.getByRole("button", { name: "Create protocol" }).click();
		await expect(page).toHaveURL(
			new RegExp(`/protocols/${shortName}-${DATE}$`),
		);

		const link = page.getByRole("link", { name: "Download PDF" });
		await expect(link).toHaveAttribute("href", /export\.pdf$/);
		const response = await page.request.get((await link.getAttribute("href"))!);
		expect(response.status()).toBe(200);
		expect(response.headers()["content-type"]).toBe("application/pdf");
		expect((await response.body()).subarray(0, 4).toString()).toBe("%PDF");
	},
);

test(
	"the start page is a dashboard with the upcoming and the recent protocols",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		await signInAdmin(page, "Dora Dashboard");
		await page.goto("/");
		await expect(
			page.getByRole("heading", { level: 2, name: "Upcoming meetings" }),
		).toBeVisible();
		await expect(
			page.getByRole("heading", { level: 2, name: "Recent protocols" }),
		).toBeVisible();
		await expectAccessible();
	},
);

test("a planned protocol opens with its agenda items collapsed, with and without JavaScript", async ({
	page,
	browser,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Olga Open");
	const suffix = randomUUID().slice(0, 8);
	const { id, shortName } = await createType(page, suffix);
	// The type's first agenda item becomes a heading of every protocol of the type.
	await gotoHydrated(`/meeting-types/${id}`);
	await page.getByRole("button", { name: "Add item" }).first().click();
	await page
		.getByRole("textbox", { name: "Title (required)", exact: true })
		.first()
		.fill("Welcome");
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(page.getByText("The settings are saved.")).toBeVisible();

	const slug = `${shortName}-${DATE}`;
	await page.goto("/protocols/new");
	await page.getByRole("combobox", { name: "Meeting type" }).selectOption(id);
	await page.getByRole("textbox", { name: "Date" }).fill(DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	await expect(page).toHaveURL(new RegExp(`/protocols/${slug}$`));

	// With JavaScript: the planned protocol's agenda item is collapsed, and it opens on request.
	await gotoHydrated(`/protocols/${slug}`);
	const expand = page
		.getByRole("button", { name: "Expand agenda item: Welcome" })
		.first();
	await expect(expand).toHaveAttribute("aria-expanded", "false");
	await expand.click();
	await expect(
		page.getByRole("button", { name: "Collapse agenda item: Welcome" }).first(),
	).toHaveAttribute("aria-expanded", "true");
	await expectAccessible();

	// Without JavaScript: the read-only view collapses the same item through a disclosure.
	const plain = await browser.newContext({ javaScriptEnabled: false });
	try {
		await plain.addCookies(await page.context().cookies());
		const reader = await plain.newPage();
		await reader.goto(`/protocols/${slug}`);
		const item = reader
			.locator("details")
			.filter({ has: reader.getByRole("heading", { name: "Welcome" }) })
			.first();
		await expect(item).toBeVisible();
		expect(
			await item.evaluate((element) => (element as HTMLDetailsElement).open),
		).toBe(false);
	} finally {
		await plain.close();
	}
});

test("a protocol is deleted after the dialog asks", async ({
	page,
	gotoHydrated,
}) => {
	await signInAdmin(page, "deleter");
	const created = await page.request.get("/test/editor-protocol");
	const { slug } = (await created.json()) as { slug: string };
	await gotoHydrated(`/protocols/${slug}`);
	const button = page.getByRole("button", { name: "Delete protocol" });
	await button.click();
	const dialog = page.getByRole("dialog");
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(page).toHaveURL(new RegExp(`/protocols/${slug}$`));
	await button.click();
	await dialog.getByRole("button", { name: "Delete protocol" }).click();
	await expect(page.getByText("The protocol was deleted.")).toBeVisible();
	expect((await page.request.get(`/protocols/${slug}`)).status()).toBe(404);
});
