import { randomUUID } from "node:crypto";
import {
	DATE,
	publishDraft,
	signInAdmin,
} from "../../../../tests/e2e/draft.ts";
import { ownAppTest } from "../../../../tests/e2e/own-app.ts";
import { addType, compileMinutes } from "../../../../tests/e2e/signing.ts";
import { expect } from "../../../../tests/e2e/test.ts";
import { startWebdav } from "../../../../tests/helpers/archive-service.ts";
import { readPdf } from "../../../../tests/helpers/pdf.ts";

/*
 * An administrator creates a target, and a meeting type chooses it. Its published protocol arrives there as a PDF,
 * and a corrected one beside it. The WebDAV server is one on this machine, which the app may call because the operator
 * allows it, so the app instance is the test's own.
 */
const test = ownAppTest(5100, { ARCHIVE_ALLOW_PRIVATE: "http://127.0.0.1" });

test("a published protocol arrives in the archive, and a correction beside it", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(300_000);
	const dav = await startWebdav();
	try {
		await signInAdmin(page, "Ada Archive");
		const enabled = await page.request.get(
			"/test/plugin-pages?active=tingbok:archive",
		);
		expect(enabled.status(), await enabled.text()).toBe(200);

		await gotoHydrated("/admin/plugins");
		const admin = page.getByRole("region", { name: "Archive targets" });
		await admin.getByRole("button", { name: "Add a target" }).click();
		const fill = (name: RegExp, value: string) =>
			admin.getByLabel(name).fill(value);
		await fill(/^Name/, "Cloud");
		await fill(/^Address/, "not a link");
		await fill(/^User name/, "archive");
		await fill(/^Password/, "wrong");
		const save = admin.getByRole("button", { name: "Save", exact: true });
		await save.click();
		await expect(admin.getByText(/Enter an address that starts/)).toBeVisible();
		await expectAccessible();
		await fill(/^Address/, dav.url);
		await save.click();
		await expect(admin.getByText("The target was saved.")).toBeVisible();
		const check = admin.getByRole("button", { name: "Test “Cloud”" });
		await check.click();
		await expect(admin.getByRole("alert")).toContainText(
			"The server refused the login",
		);
		await admin.getByRole("button", { name: "Edit “Cloud”" }).click();
		await fill(/^Password/, "secret");
		await save.click();
		await expect(admin.getByText("The target was saved.")).toBeVisible();
		await check.click();
		await expect(
			admin.getByText("“Cloud” answers, and the login works."),
		).toBeVisible();
		await expectAccessible();

		const suffix = randomUUID().slice(0, 8);
		const type = `Board ${suffix}`;
		const shortName = `a${suffix}`;
		const typeId = await addType(page, type, shortName);
		await gotoHydrated(`/meeting-types/${typeId}`);
		const section = page.getByRole("group", { name: "Archive", exact: true });
		await section.getByRole("button", { name: "Add a target" }).click();
		await expect(
			section.getByRole("combobox", { name: "Target 1", exact: true }),
		).toBeFocused();
		await page.getByRole("button", { name: "Save settings" }).click();
		await expect(
			section.getByText("The archive settings were saved."),
		).toBeVisible();
		await expectAccessible();

		await compileMinutes(page, typeId);
		await publishDraft(page);
		const folder = `/dav/${type}/${DATE.slice(0, 4)}/${DATE} ${type}`;
		const files = () => [...dav.files.keys()].toSorted();
		await expect.poll(files, { timeout: 60_000 }).toEqual([`${folder}.pdf`]);
		const { text } = await readPdf(dav.files.get(`${folder}.pdf`)!);
		expect(text).toContain(type);

		await gotoHydrated(`/protocols/${shortName}-${DATE}`);
		const panel = page.getByRole("region", { name: "Archive", exact: true });
		await expect(panel.getByText(/^Cloud: archived on /)).toBeVisible();
		await expectAccessible();

		// A file that somebody deleted comes back.
		dav.files.clear();
		await panel.getByRole("button", { name: "Send to the archive" }).click();
		await expect(
			panel.getByText("The protocol is being sent to the archive."),
		).toBeVisible();
		await expect.poll(files, { timeout: 60_000 }).toEqual([`${folder}.pdf`]);

		await page.getByRole("button", { name: "Unpublish" }).click();
		await page
			.getByRole("dialog")
			.getByRole("button", { name: "Unpublish protocol" })
			.click();
		await expect(page.getByRole("button", { name: "Publish…" })).toBeVisible();
		await publishDraft(page);
		await expect
			.poll(files, { timeout: 60_000 })
			.toEqual([`${folder} v2.pdf`, `${folder}.pdf`]);

		await gotoHydrated("/admin/plugins");
		await expect(admin.getByText("Everything has arrived.")).toBeVisible();
	} finally {
		await dav.close();
	}
});
