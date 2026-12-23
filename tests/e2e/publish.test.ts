import { readZip } from "../helpers/zip.ts";
import { expect, test } from "./test.ts";
import { draftProtocol, signInAdmin } from "./draft.ts";

/*
 * Publishing: an administrator drives a protocol from planned to published through the pages, the
 * stored PDF is served byte-identical on every download, the published protocol is read-only, and
 * unpublishing returns it to a draft without exports.
 */

test("a draft is published, read-only with a stored PDF, and unpublished again", async ({
	page,
	expectAccessible,
}) => {
	await signInAdmin(page, "Pete Publisher");
	const path = await draftProtocol(page);

	await page.getByRole("button", { name: "Publish…" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByText("Nothing blocks publishing.")).toBeVisible();
	await expectAccessible();
	await dialog.getByRole("button", { name: "Publish protocol" }).click();

	await expect(
		page.getByText("This protocol is published and cannot be edited."),
	).toBeVisible();
	await expect(page.getByRole("button", { name: "Publish…" })).toHaveCount(0);

	// The stored PDF is served, byte for byte the same every time.
	const first = await page.request.get(`${path}/export.pdf`);
	const second = await page.request.get(`${path}/export.pdf`);
	expect(first.status()).toBe(200);
	expect((await first.body()).subarray(0, 4).toString()).toBe("%PDF");
	expect((await first.body()).equals(await second.body())).toBe(true);

	// The ZIP holds the public text beside its description.
	const link = page.getByRole("link", { name: "Download ZIP (public" });
	const zip = await page.request.get((await link.getAttribute("href"))!);
	expect(zip.status()).toBe(200);
	expect([...(await readZip(await zip.body())).keys()]).toEqual([
		"protocol.public.md",
		"manifest.json",
	]);

	// Unpublishing asks first, then returns to a draft with its editors.
	await page.getByRole("button", { name: "Unpublish" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Unpublish protocol" })
		.click();
	await expect(page.getByRole("button", { name: "Publish…" })).toBeVisible();
	await expect(
		page.getByText("This protocol is published and cannot be edited."),
	).toHaveCount(0);
});
