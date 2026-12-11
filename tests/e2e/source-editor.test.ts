import { randomUUID } from "node:crypto";
import { loginAs } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The source editor on two instances of the app, which share one database: one browser on each,
 * both signed in as members of the same group. The protocol is created by the test-only route, with
 * editorial access for the group. The editors converge in both directions, and a shorthand line
 * expands on Tab with the keyboard alone.
 */
const FIRST = "http://127.0.0.1:4173";
const SECOND = "http://127.0.0.1:4174";

const source = (page: import("@playwright/test").Page) =>
	page.getByRole("textbox", { name: /Protocol source text|Quelltext/ });

test("two browsers on two instances co-edit a protocol and converge", async ({
	page,
	browser,
	request,
	loginAs: loginFirst,
	gotoHydrated,
	expectAccessible,
}) => {
	const group = `editors-${randomUUID().slice(0, 8)}`;
	const created = await request.get(
		`${FIRST}/test/editor-protocol?group=${encodeURIComponent(group)}`,
	);
	expect(created.ok()).toBe(true);
	const { id } = (await created.json()) as { id: string };

	const suffix = randomUUID().slice(0, 8);
	await loginFirst({
		name: "Anna",
		email: `anna-${suffix}@example.test`,
		groups: [group],
	});
	await gotoHydrated(`${FIRST}/test/editor?protocol=${id}&name=Anna`);

	const other = await browser.newContext();
	try {
		const ben = await other.newPage();
		await loginAs(ben, {
			name: "Ben",
			email: `ben-${suffix}@example.test`,
			groups: [group],
		});
		await ben.goto(`${SECOND}/test/editor?protocol=${id}&name=Ben`);
		await expect(ben.locator("html")).toHaveAttribute("data-hydrated", "");

		const anna = source(page);
		const benSource = source(ben);
		await expect(anna).toBeVisible();
		await expect(benSource).toBeVisible();

		await anna.click();
		await page.keyboard.type("Hello from Anna");
		await expect(benSource).toContainText("Hello from Anna");

		await benSource.click();
		await ben.keyboard.press("Control+End");
		await ben.keyboard.type("\nand Ben");
		await expect(anna).toContainText("and Ben");

		await page.keyboard.press("Control+End");
		await page.keyboard.type("\ntodo Send minutes");
		await page.keyboard.press("Tab");
		await expect(benSource).toContainText("Send minutes");
		await expect(benSource).not.toContainText("todo Send minutes");

		await expectAccessible();
	} finally {
		await other.close();
	}
});

test(
	"without JavaScript the page says that the editor needs it",
	{ tag: "@no-js" },
	async ({ request }) => {
		const response = await request.get(`${FIRST}/test/editor?protocol=none`);
		expect(response.status()).toBe(200);
		expect(await response.text()).toMatch(
			/<noscript>[^]*?(needs JavaScript|braucht JavaScript)/,
		);
	},
);
