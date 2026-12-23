import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The audit log viewer (`/admin/audit`): the entries newest first, filters, the details drawer, the
 * CSV download and the hash-chain check. An access-list change comes from the meeting type admin (a
 * new type whose lists are set on its page); a group-set change comes from a user's sign-in and a
 * refresh after the provider changed the user's groups. Every test shares one database, so the
 * assertions never depend on entries from other tests being absent.
 */

const unique = (name: string) => `${name}-${randomUUID()}@example.org`;
const TABLE = "Audit entries, newest first";
const ACCESS_CHANGED = "core:meeting-type.access-changed";
const GROUPS_CHANGED = "core:user.groups-changed";

/** Signs `page` in as an admin. */
async function signInAdmin(page: Page, name: string) {
	// The provider keeps every user of the run, so the name gets a suffix: other tests pick users by name.
	const suffix = randomUUID().slice(0, 8);
	const email = unique(name);
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

test("an access-list change is recorded, filtered, shown in the drawer and verified", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Aron Audit");

	// Record a change: a new meeting type whose access lists are set on its page.
	const suffix = randomUUID().slice(0, 8);
	await gotoHydrated("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Audit ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`a${suffix.slice(0, 6)}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	// Other tests save access lists in parallel, so the entry is the one for this meeting type.
	const typeId = new URL(page.url()).pathname.split("/").pop()!;
	await page
		.getByRole("combobox", {
			name: "Public (may read published protocols)",
			exact: true,
		})
		.fill("member");
	// A click chooses the typed name (its "Add" entry). Enter is not reliably delivered under load.
	await page
		.getByRole("listbox", {
			name: "Public (may read published protocols)",
			exact: true,
		})
		.getByRole("option")
		.first()
		.click();
	await page
		.getByRole("combobox", {
			name: "Manage (may change this type)",
			exact: true,
		})
		.fill("chair");
	await page
		.getByRole("listbox", {
			name: "Manage (may change this type)",
			exact: true,
		})
		.getByRole("option")
		.first()
		.click();
	await page.getByRole("button", { name: "Save access lists" }).click();
	await expect(page.getByText("The access lists are saved.")).toBeVisible();

	// The list, filtered by action through the filter form.
	await page.goto("/admin/audit");
	await expect(page).toHaveTitle("Audit log · Tingbok");
	await page.getByLabel("Action", { exact: true }).fill(ACCESS_CHANGED);
	await page.getByRole("button", { name: "Show entries" }).click();
	await expect(page).toHaveURL(/action=core/);
	const table = page.getByRole("table", { name: TABLE });
	const ownRow = table
		.getByRole("row")
		.filter({ hasText: ACCESS_CHANGED })
		.filter({ hasText: typeId })
		.first();
	await expect(ownRow).toBeVisible();

	// The drawer shows the lists before and after the change.
	await ownRow.getByRole("link", { name: /^Details of entry/ }).click();
	const drawer = page.getByRole("dialog");
	await expect(drawer).toBeVisible();
	await expect(drawer).toContainText(ACCESS_CHANGED);
	await expect(drawer).toContainText("member");
	await expect(drawer).toContainText("chair");
	await expectAccessible();

	// Closing the drawer goes back to the list.
	await page.keyboard.press("Escape");
	await expect(page).not.toHaveURL(/entry=/);

	// The chain of the whole log checks out.
	await page.getByRole("button", { name: "Verify the chain" }).click();
	await expect(
		page.getByText(/The chain is intact: \d+ entries checked\./),
	).toBeVisible();
});

test("a changed group set is recorded, and the CSV download carries it", async ({
	page,
	browser,
	expectAccessible,
}, testInfo) => {
	// The user signs in from a browser of its own, and its groups change at the provider.
	const email = unique("greta");
	const id = await upsertMockUser({
		name: "Greta Groups",
		email,
		groups: ["member"],
	});
	const address = `10.${[...randomBytes(3)].join(".")}`;
	const member = await browser.newContext({
		extraHTTPHeaders: { "x-forwarded-for": address },
	});
	const memberPage = await member.newPage();
	await signInAs(memberPage, email);
	await upsertMockUser(
		{ name: "Greta Groups", email, groups: ["member", "recorder"] },
		id,
	);
	// A visit after the next refresh (2 s in the e2e server) records the new group set.
	await expect
		.poll(
			async () => {
				await memberPage.goto("/test/auth");
				return memberPage.getByTestId("whoami-groups").textContent();
			},
			{ timeout: 15_000 },
		)
		.toBe("member,recorder");
	await member.close();

	await signInAdmin(page, "Aron Audit");
	await page.goto(`/admin/audit?action=${encodeURIComponent(GROUPS_CHANGED)}`);
	const table = page.getByRole("table", { name: TABLE });
	await expect(
		table.getByRole("row").filter({ hasText: GROUPS_CHANGED }).first(),
	).toBeVisible();
	await page
		.getByRole("link", { name: /^Details of entry/ })
		.first()
		.click();
	await expect(page.getByRole("dialog")).toContainText(GROUPS_CHANGED);
	await page.keyboard.press("Escape");
	await expectAccessible();

	// The CSV download: the whole log with a byte order mark, a header row, and the new group.
	await page.goto("/admin/audit");
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		page.getByRole("link", { name: "Download as CSV" }).click(),
	]);
	expect(download.suggestedFilename()).toMatch(
		/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/,
	);
	const csv = testInfo.outputPath("audit.csv");
	await download.saveAs(csv);
	const bytes = await readFile(csv);
	expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
	const text = bytes.subarray(3).toString("utf8");
	expect(text.split("\r\n")[0]).toMatch(/^seq,at,actor_kind,/);
	expect(text).toContain(GROUPS_CHANGED);
	expect(text).toContain("recorder");
});

test(
	"the audit log lists and filters its entries without JavaScript",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		await signInAdmin(page, "Nora Nojs");
		await page.goto("/admin/audit");
		const table = page.getByRole("table", { name: TABLE });
		await expect(
			table.getByRole("row").filter({ hasText: GROUPS_CHANGED }).first(),
		).toBeVisible();
		await page.getByLabel("Action", { exact: true }).fill(GROUPS_CHANGED);
		await page.getByRole("button", { name: "Show entries" }).click();
		await expect(page).toHaveURL(/action=core/);
		// Row 0 is the header; every entry of the filtered action is a group-set change.
		await expect(table.getByRole("row").nth(1)).toContainText(GROUPS_CHANGED);
		await expectAccessible();
	},
);
