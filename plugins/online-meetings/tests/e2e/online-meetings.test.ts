import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { decodeJwt } from "jose";
import { signInAdmin } from "../../../../tests/e2e/draft.ts";
import { expect, test } from "../../../../tests/e2e/test.ts";

/*
 * An administrator chooses the video server of a meeting type, and people join a meeting of that type from its
 * protocol and from the link that calendars and mails show. The video server is not called: the journey ends with the
 * personal link the app sends a person to.
 */

const PAGE = "/x/tingbok/online-meetings/join?protocol=";

test.beforeEach(async ({ page }) => {
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:meetings,tingbok:online-meetings",
	);
	expect(enabled.status(), await enabled.text()).toBe(200);
});

/** Creates a meeting type whose meetings run on a Jitsi server with tokens; returns its id. */
async function createType(
	page: Page,
	gotoHydrated: (url: string) => Promise<void>,
): Promise<string> {
	const suffix = randomUUID().slice(0, 8);
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Board ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`o${suffix}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);

	await gotoHydrated(new URL(page.url()).pathname);
	await page
		.getByRole("combobox", { name: "Video server" })
		.selectOption("Jitsi Meet");
	const address = page.getByRole("textbox", {
		name: "Address of the Jitsi server",
	});
	const save = page.getByRole("button", { name: "Save settings" });
	await address.fill("meet.example.org");
	await save.click();
	await expect(page.getByText(/Enter an address that starts/)).toBeVisible();
	await address.fill("https://meet.example.org/");
	await page.getByRole("textbox", { name: "App ID" }).fill("tingbok");
	await page.getByLabel("App secret").fill("a secret of the server");
	await save.click();
	await expect(
		page.getByText("The settings of the online meetings were saved."),
	).toBeVisible();
	return new URL(page.url()).pathname.split("/").pop()!;
}

/** Creates a protocol of the type, held some days from today without a time, and opens it. */
async function createProtocol(
	page: Page,
	{ typeId, inDays }: { typeId: string; inDays: number },
): Promise<string> {
	await page.goto("/protocols/new");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption(typeId);
	await page
		.getByRole("textbox", { name: "Date" })
		.fill(Temporal.Now.plainDateISO().add({ days: inDays }).toString());
	await page.getByRole("button", { name: "Create protocol" }).click();
	await expect(page).toHaveURL(/\/protocols\/o[^/]+$/);
	return new URL(page.url()).pathname;
}

test("people join the meeting of today from its protocol, each with a link of their own", async ({
	page,
	gotoHydrated,
	expectAccessible,
}) => {
	await signInAdmin(page, "Olga Online");
	const typeId = await createType(page, gotoHydrated);
	await gotoHydrated(`/meeting-types/${typeId}`);
	await expect(page.getByLabel("App secret")).toHaveValue("");
	await expect(page.getByText(/A secret is stored/)).toBeVisible();
	await expectAccessible();

	const path = await createProtocol(page, { typeId, inDays: 0 });
	await gotoHydrated(path);
	const details = page.getByRole("complementary", { name: "Protocol details" });
	const join = details.getByRole("link", { name: /Join the online meeting/ });
	await expect(join).toBeVisible();
	await expectAccessible();

	const href = (await join.getAttribute("href"))!;
	const sent = await page.request.get(href, { maxRedirects: 0 });
	expect(sent.status()).toBe(303);
	const link = new URL(sent.headers()["location"]!);
	expect(link.origin).toBe("https://meet.example.org");
	expect(link.pathname).toMatch(/^\/tingbok-[0-9a-f]{32}$/);
	expect(decodeJwt(link.searchParams.get("jwt")!)).toMatchObject({
		iss: "tingbok",
		room: link.pathname.slice(1),
		context: {
			user: {
				name: expect.stringContaining("Olga Online"),
				moderator: "true",
			},
		},
	});

	// The page for people who are early or were not let in offers the same link.
	await gotoHydrated(`${PAGE}${href.split("/").pop()!}`);
	await expect(
		page.getByRole("heading", { level: 1, name: "Online meeting" }),
	).toBeVisible();
	await expect(
		page.getByRole("link", { name: /Join the online meeting/ }),
	).toHaveAttribute("href", href);
	await expectAccessible();
	await page.getByRole("link", { name: "Open the protocol" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}$`));
});

test("a visitor signs in first and comes back to the meeting, also without JavaScript", async ({
	page,
	browser,
	baseURL,
	gotoHydrated,
}) => {
	await signInAdmin(page, "Nora Noscript");
	const typeId = await createType(page, gotoHydrated);
	await gotoHydrated(await createProtocol(page, { typeId, inDays: 1 }));
	const early = page.getByText(/You can join from/);
	await expect(early).toBeVisible();
	const { protocolId } = await page.evaluate(async () => {
		const link = document.querySelector("noscript")!;
		const found = [...document.querySelectorAll("noscript")]
			.map((node) => /join\?protocol=([0-9a-f-]{36})/.exec(node.textContent!))
			.find((match) => match !== null);
		return { protocolId: found?.[1] ?? link.textContent! };
	});

	const context = await browser.newContext({
		baseURL: baseURL!,
		javaScriptEnabled: false,
		storageState: await page.context().storageState(),
	});
	const plain = await context.newPage();
	await plain.goto(`${PAGE}${protocolId}`);
	await expect(plain.getByText(/You can join from/)).toBeVisible();
	await expect(plain.getByText(/Open this page again then/)).toBeVisible();
	await context.close();

	// The link that calendars and mails show leads somebody who is early to that page, and a visitor to the
	// sign-in page, which leads back.
	const link = `/api/v1/plugins/tingbok/online-meetings/join/${protocolId}`;
	await page.goto(link);
	await expect(early).toBeVisible();
	const visitor = await browser.newContext({ baseURL: baseURL! });
	const guest = await visitor.newPage();
	await guest.goto(link);
	await expect(guest.getByRole("button", { name: /Sign in/ })).toBeVisible();
	const back = new URL(guest.url()).searchParams.get("redirect");
	expect(back).toBe(`${PAGE}${protocolId}`);
	await visitor.close();
});
