import { expect, test } from "../../../../../e2e/test.ts";

test("the page of an installed plugin opens for an anonymous visitor", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	const enabled = await page.request.get(
		"/test/plugin-pages?active=tingbok:sample",
	);
	expect(enabled.status()).toBe(200);
	await gotoHydrated("/p/x/tingbok/sample/hello");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(
		"Official sample",
	);
	await expectAccessible();
});
