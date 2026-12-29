import { randomUUID } from "node:crypto";
import { signInAs, upsertMockUser } from "../helpers/login.ts";
import { expect, test } from "./test.ts";

test(
	"signs in from the header and out again",
	{ tag: ["@smoke", "@no-js"] },
	async ({ page }) => {
		const email = `sam-${randomUUID()}@example.org`;
		await upsertMockUser({ name: "Sam Sign-In", email });
		await page.goto("/");
		const banner = page.getByRole("banner");
		await banner.getByRole("link", { name: "Sign in" }).click();
		await expect(page).toHaveURL("/login");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");

		await signInAs(page, email);
		await expect(page).toHaveURL("/");
		await expect(
			banner.getByRole("button", { name: "Sam Sign-In" }),
		).toBeVisible();
		await expect(banner.getByRole("link", { name: "Sign in" })).toHaveCount(0);

		await banner.getByRole("button", { name: "Sam Sign-In" }).click();
		await page.getByRole("menuitem", { name: "Sign out" }).click();
		await expect(page).toHaveURL("/");
		await expect(banner.getByRole("link", { name: "Sign in" })).toBeVisible();
		await expect(
			banner.getByRole("button", { name: "Sam Sign-In" }),
		).toHaveCount(0);
	},
);

test(
	"returns to the page signing in started from",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		const email = `rita-${randomUUID()}@example.org`;
		await upsertMockUser({ name: "Rita Return", email });
		await page.goto("/login?redirect=%2Ftest%2Fneeds-js");
		await page
			.getByRole("main")
			.getByRole("button", { name: "Sign in" })
			.click();
		await page
			.getByRole("listitem")
			.filter({ hasText: email })
			.getByRole("button")
			.click();
		await expect(page).toHaveURL("/test/needs-js");
		await expect(
			page.getByRole("banner").getByRole("button", { name: "Rita Return" }),
		).toBeVisible();
	},
);

test(
	"signs in again to confirm a step, and only with the same account",
	{ tag: ["@smoke", "@no-js"] },
	async ({ page, expectAccessible }) => {
		const id = randomUUID();
		const email = `fay-${id}@example.org`;
		const other = `ole-${id}@example.org`;
		await upsertMockUser({ name: "Fay Fresh", email });
		await upsertMockUser({ name: "Ole Other", email: other });
		// Somebody without a session signs in first.
		await page.goto("/confirm?redirect=%2Fsettings");
		await expect(page).toHaveURL(/\/login\?/);
		const choose = (mail: string) =>
			page
				.getByRole("listitem")
				.filter({ hasText: mail })
				.getByRole("button")
				.click();
		await page
			.getByRole("main")
			.getByRole("button", { name: "Sign in" })
			.click();
		await choose(email);
		const heading = page.getByRole("heading", { level: 1 });
		await expect(heading).toHaveText("Confirm that it is you");
		await expectAccessible();

		const signInAgainAs = async (mail: string) => {
			await page.getByRole("button", { name: "Sign in again" }).click();
			await choose(mail);
		};
		await signInAgainAs(other);
		await expect(page.getByRole("alert").first()).toContainText(
			"You signed in with another account.",
		);
		await expect(
			page.getByRole("banner").getByRole("button", { name: "Fay Fresh" }),
		).toBeVisible();
		await signInAgainAs(email);
		await expect(page).toHaveURL("/settings");
		await expect(
			page.getByRole("banner").getByRole("button", { name: "Fay Fresh" }),
		).toBeVisible();
	},
);

test("a signed-in user is sent on from the sign-in page", async ({
	page,
	loginAs,
}) => {
	await loginAs({
		name: "Otto Onward",
		email: `otto-${randomUUID()}@example.org`,
	});
	await page.goto("/login?redirect=%2Ftest%2Fneeds-js");
	await expect(page).toHaveURL("/test/needs-js");
});

test("loginAs signs in, and again from its cached session", async ({
	page,
	context,
	loginAs,
}) => {
	const user = {
		name: "Cara Cache",
		email: `cara-${randomUUID()}@example.org`,
		groups: ["member"],
	};
	await loginAs(user);
	await expect(
		page.getByRole("banner").getByRole("button", { name: "Cara Cache" }),
	).toBeVisible();
	await context.clearCookies();
	await page.reload();
	await expect(
		page.getByRole("banner").getByRole("link", { name: "Sign in" }),
	).toBeVisible();
	await loginAs(user);
	await expect(
		page.getByRole("banner").getByRole("button", { name: "Cara Cache" }),
	).toBeVisible();
});

test("a protected remote function rejects a caller who is not signed in", async ({
	page,
	loginAs,
}) => {
	const answer = page.waitForResponse((response) =>
		response.url().includes("/_app/remote/"),
	);
	await page.goto("/test/auth");
	// Remote functions report errors in the body of their response.
	expect(await (await answer).json()).toMatchObject({
		type: "error",
		error: { status: 401, code: "unauthenticated" },
	});
	await expect(page.getByTestId("whoami-error")).toHaveText("401");

	await loginAs({
		name: "Wanda Who",
		email: `wanda-${randomUUID()}@example.org`,
	});
	await page.goto("/test/auth");
	await expect(page.getByTestId("whoami")).toHaveText(
		/^Wanda Who wanda-.+@example\.org$/,
	);
});

test("there is no password or other credential sign-in", async ({
	request,
}) => {
	for (const path of [
		"/api/auth/sign-in/email",
		"/api/auth/sign-up/email",
		"/api/auth/request-password-reset",
		"/api/auth/reset-password",
		"/api/auth/change-password",
		"/api/auth/send-verification-email",
	]) {
		const response = await request.post(path, {
			data: { email: "eve@example.org", password: "correct horse battery" },
		});
		expect(response.status(), path).toBe(404);
	}
});

test("better-auth serves only the provider's callback over HTTP", async ({
	request,
}) => {
	for (const path of [
		"/api/auth/sign-in/social",
		"/api/auth/update-user",
		"/api/auth/get-access-token",
		"/api/auth/refresh-token",
		"/api/auth/link-social",
		"/api/auth/revoke-sessions",
		"/api/auth/delete-user",
	]) {
		const response = await request.post(path, { data: {} });
		expect(response.status(), path).toBe(404);
	}
	for (const path of [
		"/api/auth/get-session",
		"/api/auth/list-sessions",
		"/api/auth/list-accounts",
		"/api/auth/account-info",
		"/api/auth/ok",
		"/api/auth/error",
	]) {
		expect((await request.get(path)).status(), path).toBe(404);
	}
});

test.describe("the user's language", () => {
	test(
		"is the one of the first sign-in, and later sign-ins in another language keep it",
		{ tag: ["@no-js"] },
		async ({ browser }) => {
			const email = `greta-${randomUUID()}@example.org`;
			await upsertMockUser({ name: "Greta Grün", email });
			const german = await browser.newContext({ locale: "de-DE" });
			const first = await german.newPage();
			await first.goto("/");
			await expect(first.locator("html")).toHaveAttribute("lang", "de");
			await signInAs(first, email);
			await expect(
				first.getByRole("banner").getByRole("button", { name: "Greta Grün" }),
			).toBeVisible();
			await german.close();

			const english = await browser.newContext({ locale: "en-GB" });
			const later = await english.newPage();
			await later.goto("/");
			await expect(later.locator("html")).toHaveAttribute("lang", "en");
			await signInAs(later, email);
			// The page is rendered on the server in the saved language, not the browser's.
			await expect(later.locator("html")).toHaveAttribute("lang", "de");
			await expect(later.getByRole("heading", { level: 1 })).toHaveText(
				"Startseite",
			);
			await english.close();
		},
	);
});

for (const { locale, browser, title } of [
	{ locale: "en", browser: "en-GB", title: "Sign in" },
	{ locale: "de", browser: "de-DE", title: "Anmelden" },
] as const) {
	test.describe(`the sign-in page in ${locale}`, () => {
		test.use({ locale: browser });

		for (const theme of ["light", "dark"] as const) {
			test(`is accessible, also with a notice (${theme})`, async ({
				page,
				expectAccessible,
			}) => {
				await page.emulateMedia({ colorScheme: theme });
				await page.goto("/login?error=failed");
				await expect(page).toHaveTitle(`${title} · Tingbok`);
				await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
				await expectAccessible();
			});
		}
	});
}
