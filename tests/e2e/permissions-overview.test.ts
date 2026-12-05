import type { Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The permissions overview (`/admin/permissions`): every registered permission with its rule and
 * its direct and effective implications, the implications that grant nothing and the known groups.
 * The fixture plugin's permissions (`fixture:notes.*`) come from the test routes, so the page shows
 * plugin rows before plugins exist (P3).
 */

const unique = (name: string) => `${name}-${randomUUID()}@example.org`;

/** Signs `page` in as a new user in `groups`. */
async function signInWithGroups(page: Page, name: string, groups: string[]) {
	// The provider keeps every user of the run, so the name gets a suffix: other tests pick users by name.
	const suffix = randomUUID().slice(0, 8);
	const email = unique(name);
	await upsertMockUser({ name: `${name} ${suffix}`, email, groups });
	await signInAs(page, email);
}

const TABLE = "Permissions, their rules and implications";

test(
	"an admin sees every permission with its rule, its implications and where it is checked",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		await signInWithGroups(page, "Perla Permit", ["admin"]);
		await page.goto("/admin/permissions");
		await expect(page).toHaveTitle("Permissions · Tingbok");
		const table = page.getByRole("table", { name: TABLE });
		// A row starts with its permission's id; other rows only name it in their implications.
		const row = (id: string) =>
			table.getByRole("row", {
				name: new RegExp(`^${id.replaceAll(".", "\\.")}\\s`),
			});

		// A core permission, with the source file that checks it.
		await expect(row("core:audit.read")).toContainText("Read the audit log");
		await expect(row("core:audit.read")).toContainText(
			"src/lib/remote/audit.remote.ts",
		);

		// The plugin permission, declared by its owner, implied by a core permission.
		await expect(row("fixture:notes.read")).toContainText(
			"Read the fixture plugin's notes",
		);
		await expect(row("fixture:notes.read")).toContainText(
			"Declared by fixture:notes",
		);
		await expect(row("fixture:notes.read")).toContainText("core:protocol.edit");

		// The implication seen from the other side: a core permission implies the plugin's.
		await expect(row("core:protocol.edit")).toContainText("fixture:notes.read");

		// An implication from a source that is not registered is flagged, not hidden.
		// The alert's title is a paragraph (the SDK's Alert), not a heading.
		await expect(
			page.getByText("Implications that grant nothing", { exact: true }),
		).toBeVisible();
		await expect(
			page.getByText("core:nothing.here", { exact: false }).first(),
		).toBeVisible();

		const groups = page.getByRole("table", {
			name: "Known groups and where they are used",
		});
		await expect(
			groups.getByRole("row").filter({ hasText: "admin" }),
		).toContainText("Admin group: administration of the instance");

		await expectAccessible();
	},
);

test("anonymous visitors are sent to sign in", async ({ page }) => {
	await page.goto("/admin/permissions");
	await expect(page).toHaveURL(/\/login\?redirect=%2Fadmin%2Fpermissions/);
});

test("a signed-in user who is not an admin gets a 403 and no overview", async ({
	page,
}) => {
	await signInWithGroups(page, "Mona Member", ["member"]);
	const response = await page.goto("/admin/permissions");
	expect(response?.status()).toBe(403);
	await expect(page.getByRole("table", { name: TABLE })).toHaveCount(0);
});
