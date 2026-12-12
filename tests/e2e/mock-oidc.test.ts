import { randomBytes, createHash } from "node:crypto";
import { BASE_URL } from "../../playwright.config.ts";
import { MOCK_OIDC_URL, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

function authorizeUrl(extra: Record<string, string> = {}): string {
	const challenge = createHash("sha256")
		.update(randomBytes(32).toString("base64url"))
		.digest("base64url");
	return `${MOCK_OIDC_URL}/authorize?${new URLSearchParams({
		client_id: "tingbok-dev",
		redirect_uri: `${BASE_URL}/auth/callback`,
		response_type: "code",
		scope: "openid profile email offline_access",
		state: "e2e",
		code_challenge: challenge,
		code_challenge_method: "S256",
		...extra,
	})}`;
}

test(
	"the mock identity provider's login page is accessible",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		// The first chromium test of a run starts the browser cold, and every test that signs in adds a
		// user to this page, which the accessibility check then walks: under the full parallel run it can
		// take longer than the default 30 s, so this test gets more time.
		test.setTimeout(180_000);
		await page.goto(authorizeUrl());
		await expect(
			page.getByText("Mock identity provider, development only"),
		).toBeVisible();
		// Tests that sign in create users of the same name at this provider: the seeded one is the first.
		await expect(
			page.getByRole("button", { name: "Ada Admin" }).first(),
		).toBeVisible();
		await expectAccessible();
	},
);

test(
	"a seeded user signs in from the login page without JavaScript",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		await page.goto(authorizeUrl());
		await page.getByRole("button", { name: "Mia Member" }).click();
		await page.waitForURL(/\/auth\/callback\?code=.+&state=e2e/);
	},
);

test("a test user with any claims can be created through the control API", async ({
	request,
}) => {
	const id = await upsertMockUser({
		name: "Pat Tester",
		email: "pat@example.org",
		groups: ["/board/members"],
		claims: { realm_access: { roles: ["x"] } },
	});
	const state = await (
		await request.get(`${MOCK_OIDC_URL}/__mock/state`)
	).json();
	expect(state.users).toContainEqual(
		expect.objectContaining({ id, groups: ["/board/members"] }),
	);
});
