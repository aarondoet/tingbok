import { randomUUID } from "node:crypto";
import { MOCK_OIDC_URL, signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

/*
 * The users' groups from the identity provider. The e2e server refreshes them every 2 seconds
 * (GROUPS_REFRESH_INTERVAL_SECONDS in playwright.config.ts).
 */

const unique = (name: string) => `${name}-${randomUUID()}@example.org`;

/** Replaces the mock user's groups at the provider. */
async function setGroups(
	id: string,
	user: { name: string; email: string },
	groups: string[],
) {
	await upsertMockUser({ ...user, groups }, id);
}

test(
	"a sign-in without a groups claim explains it once, then goes on",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		const email = unique("nina");
		await upsertMockUser({ name: "Nina No Groups", email, groups: undefined });
		await signInAs(page, email);
		await expect(page).toHaveURL("/no-groups");
		await expect(
			page.getByRole("heading", { level: 1, name: "No groups received" }),
		).toBeVisible();
		await expectAccessible();
		await page.getByRole("link", { name: "Continue" }).click();
		await expect(page).toHaveURL("/");
		await expect(
			page.getByRole("banner").getByRole("button", { name: "Nina No Groups" }),
		).toBeVisible();
	},
);

test("a changed group set shows after the next refresh; a removed admin loses the admin group", async ({
	page,
}) => {
	const user = { name: "Greta Groups", email: unique("greta") };
	const id = await upsertMockUser({ ...user, groups: ["admin", "member"] });
	await signInAs(page, user.email);
	await page.goto("/test/auth");
	await expect(page.getByTestId("whoami-groups")).toHaveText("admin,member");

	await setGroups(id, user, ["member", "recorder"]);
	await expect
		.poll(
			async () => {
				await page.goto("/test/auth");
				return page.getByTestId("whoami-groups").textContent();
			},
			{ timeout: 15_000 },
		)
		.toBe("member,recorder");
});

test("a membership changed at the provider applies at the next sign-in", async ({
	page,
}) => {
	const user = { name: "Lars Login", email: unique("lars") };
	const id = await upsertMockUser({ ...user, groups: ["member"] });
	await signInAs(page, user.email);
	await setGroups(id, user, ["board-member", "member"]);
	await page.context().clearCookies();
	await signInAs(page, user.email);
	await page.goto("/test/auth");
	await expect(page.getByTestId("whoami-groups")).toHaveText(
		"board-member,member",
	);
});

test(
	"a revoked user's session ends at the next check, with a message on the sign-in page",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		const user = { name: "Rolf Revoked", email: unique("rolf") };
		const id = await upsertMockUser({ ...user, groups: ["member"] });
		await signInAs(page, user.email);
		const revoked = await fetch(
			`${MOCK_OIDC_URL}/__mock/users/${encodeURIComponent(id)}/revoke`,
			{ method: "POST" },
		);
		expect(revoked.status).toBe(204);
		await expect
			.poll(
				async () => {
					await page.goto("/");
					return new URL(page.url()).pathname;
				},
				{ timeout: 15_000 },
			)
			.toBe("/login");
		// A widget's request may have noticed first; the page load after it only knows that the session is gone.
		expect(["session-ended", "signed-out"]).toContain(
			new URL(page.url()).searchParams.get("error"),
		);
		await expect(page.getByRole("main").getByRole("alert")).toContainText(
			"Your session has ended",
		);
		await expect(
			page.getByRole("banner").getByRole("button", { name: "Rolf Revoked" }),
		).toHaveCount(0);
	},
);
