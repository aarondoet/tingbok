import { createHash, randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { addAuthor, startMeeting } from "../../../../tests/e2e/author.ts";
import { DATE, publishDraft } from "../../../../tests/e2e/draft.ts";
import { expect, test } from "../../../../tests/e2e/test.ts";
import { signInAs, upsertMockUser } from "../../../../tests/helpers/login.ts";
import {
	MAIL_WAIT_MS,
	type MailCatcher,
	startMailCatcher,
} from "../../../../tests/helpers/mailpit.ts";
import { readPdf } from "../../../../tests/helpers/pdf.ts";

/*
 * A meeting type gets two roles. Its published protocol waits for them, two people sign in again and sign, and
 * everybody can download the signed copy. Unpublishing makes the signatures void.
 */
test.use({ actionTimeout: 15_000 });

let catcher: MailCatcher;
test.beforeAll(async () => {
	catcher = await startMailCatcher();
});
test.afterAll(async () => {
	await catcher?.stop();
});

type Go = (url: string) => Promise<void>;

async function addGroup(page: Page, go: Go, name: string, member: string) {
	await go("/x/builtin/people/groups");
	const add = page.getByRole("region", { name: "Add group" });
	await add.getByRole("textbox", { name: /^Display name/ }).fill(name);
	await add
		.getByRole("textbox", { name: /^Handle/ })
		.fill(name.toLowerCase().replaceAll(" ", "-"));
	await add.getByRole("button", { name: "Add group" }).click();
	const card = page.getByRole("region", { name });
	await card.getByRole("combobox", { name: "Add members" }).fill(member);
	await page.getByRole("option", { name: member }).click();
	await card.getByRole("button", { name: "Save members" }).click();
	await expect(
		card.getByRole("textbox", { name: `Role of ${member}` }),
	).toBeVisible();
}

/** Signs in again at the provider and signs for a role, from the page of the protocol. */
async function sign(page: Page, email: string, role: string) {
	const panel = page.getByRole("region", { name: "Signatures" });
	await panel.getByRole("link", { name: "Sign in again" }).click();
	await page.getByRole("button", { name: "Sign in again" }).click();
	await page
		.getByRole("listitem")
		.filter({ hasText: email })
		.getByRole("button")
		.click();
	await expect(page).toHaveURL(/#signatures$/);
	await panel.getByRole("button", { name: `Sign as ${role}` }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: `Sign as ${role}` })
		.click();
	await expect(panel.getByText("You have signed this protocol.")).toBeVisible();
}

test("a published protocol is signed by two roles, and unpublishing voids it", async ({
	page,
	browser,
	baseURL,
	gotoHydrated,
	expectAccessible,
}) => {
	test.setTimeout(MAIL_WAIT_MS + 240_000);
	const suffix = randomUUID().slice(0, 8);
	const chair = `Ada Adler ${suffix}`;
	const chairMail = `ada-${suffix}@example.org`;
	const writer = `Ben Brandt ${suffix}`;
	const writerMail = `ben-${suffix}@example.org`;
	await upsertMockUser({ name: chair, email: chairMail, groups: ["admin"] });
	await upsertMockUser({ name: writer, email: writerMail, groups: ["admin"] });
	await signInAs(page, chairMail);
	const second = await browser.newContext({ baseURL: baseURL! });
	const other = await second.newPage();
	await signInAs(other, writerMail);
	const enabled = await page.request.get(
		"/test/plugin-pages?active=builtin:people,builtin:mail,tingbok:signatures",
	);
	expect(enabled.status(), await enabled.text()).toBe(200);
	const configured = await page.request.get(
		`/test/mail?op=configure&host=${catcher.smtp.host}&port=${catcher.smtp.port}`,
	);
	expect(configured.ok()).toBe(true);
	// The directory gets both shortly after the sign-in.
	await expect(async () => {
		await gotoHydrated("/x/builtin/people");
		for (const name of [chair, writer]) {
			await expect(
				page
					.getByRole("table", { name: "People" })
					.getByRole("button", { name: new RegExp(name) }),
			).toBeVisible({ timeout: 1000 });
		}
	}).toPass({ timeout: 20_000 });
	await addGroup(page, gotoHydrated, `Chairs ${suffix}`, chair);
	await addGroup(page, gotoHydrated, `Writers ${suffix}`, writer);

	// The roles are saved together with the meeting type, which the public may read.
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Board ${suffix}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(`s${suffix}`);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const typeId = new URL(page.url()).pathname.split("/").pop()!;
	await gotoHydrated(`/meeting-types/${typeId}`);
	await page
		.getByRole("checkbox", { name: /^Read without signing in/ })
		.check();
	const settings = page.getByRole("group", { name: "Signatures", exact: true });
	const roles = [
		["Chair", `Chairs ${suffix}`],
		["Minute taker", `Writers ${suffix}`],
	] as const;
	for (const [index, [name, group]] of roles.entries()) {
		await settings.getByRole("button", { name: "Add role" }).click();
		await settings
			.getByRole("textbox", { name: new RegExp(`^Name of role ${index + 1}`) })
			.fill(name);
		await settings
			.getByRole("combobox", {
				name: new RegExp(`^Who may sign for role ${index + 1}`),
			})
			.selectOption({ label: group });
	}
	await expectAccessible();
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(settings.getByText("The signatures were saved.")).toBeVisible();

	await page.goto("/protocols/new");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption(typeId);
	await page.getByRole("textbox", { name: "Date" }).fill(DATE);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const slug = `s${suffix}-${DATE}`;
	const protocol = `/protocols/${slug}`;
	await expect(page).toHaveURL(new RegExp(`${protocol}$`));
	await startMeeting(page);
	await addAuthor(page);
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
	await publishDraft(page);

	// Both get a mail, and find the protocol in their list.
	for (const address of [chairMail, writerMail]) {
		await expect
			.poll(
				async () =>
					(await catcher.mails()).some(
						({ to, subject }) =>
							to.includes(address) && subject.startsWith("Please sign: "),
					),
				{ timeout: MAIL_WAIT_MS },
			)
			.toBe(true);
	}
	await gotoHydrated("/x/tingbok/signatures");
	await expectAccessible();
	await page
		.getByRole("link", { name: new RegExp(`^Board ${suffix}`) })
		.click();
	const panel = page.getByRole("region", { name: "Signatures" });
	await expect(
		panel.getByText("This protocol is waiting for signatures."),
	).toBeVisible();
	await expectAccessible();
	await sign(page, chairMail, "Chair");
	await expect(panel.getByText(new RegExp(`^${chair}`))).toBeVisible();
	const signedPdf = `/api/v1/plugins/tingbok/signatures/protocols/${slug}/signed.pdf`;
	expect((await page.request.get(signedPdf)).status()).toBe(404);

	await other.goto(protocol);
	await expect(other.locator("html")).toHaveAttribute("data-hydrated", "");
	await sign(other, writerMail, "Minute taker");
	await expect(
		other
			.getByRole("region", { name: "Signatures" })
			.getByText("Everybody who has to sign this protocol has signed it."),
	).toBeVisible();
	await second.close();

	// Everybody who may read the protocol sees the signatures, also without an account and without JavaScript.
	const anonymous = await browser.newContext({
		baseURL: baseURL!,
		javaScriptEnabled: false,
	});
	const reader = await anonymous.newPage();
	await reader.goto(`/p/s${suffix}/${slug}`);
	await reader.getByRole("link", { name: "Signatures", exact: true }).click();
	await expect(reader.getByText(new RegExp(`^${writer}`))).toBeVisible();
	const href = await reader
		.getByRole("link", { name: "Signed PDF", exact: true })
		.getAttribute("href");
	const copy = await reader.request.get(href!);
	expect(copy.status()).toBe(200);
	const bytes = new Uint8Array(await copy.body());
	const original = new Uint8Array(
		await (await reader.request.get(`${protocol}/export.pdf`)).body(),
	);
	// The copy starts with the published file, byte for byte, and names its checksum.
	expect(Buffer.from(bytes.subarray(0, original.length))).toEqual(
		Buffer.from(original),
	);
	const { text } = await readPdf(bytes);
	expect(text).toContain(chair);
	expect(text).toContain("Minute taker");
	expect(text.replaceAll(/\s/g, "")).toContain(
		createHash("sha256").update(original).digest("hex"),
	);
	await gotoHydrated(`/p/x/tingbok/signatures/protocol?slug=${slug}`);
	await expectAccessible();
	await anonymous.close();

	await gotoHydrated(protocol);
	await expect(
		page.getByRole("link", { name: "Signed PDF", exact: true }).first(),
	).toBeVisible();
	await page.getByRole("button", { name: "Unpublish" }).click();
	await page
		.getByRole("dialog")
		.getByRole("button", { name: "Unpublish protocol" })
		.click();
	await expect(page.getByRole("button", { name: "Publish…" })).toBeVisible();
	await expect(async () => {
		expect((await page.request.get(signedPdf)).status()).toBe(404);
	}).toPass({ timeout: 30_000 });
	await publishDraft(page);
	await expect(async () => {
		await page.reload();
		await expect(panel.getByText("Earlier signatures are void")).toBeVisible({
			timeout: 3_000,
		});
	}).toPass({ timeout: 30_000 });
	await expectAccessible();
});
