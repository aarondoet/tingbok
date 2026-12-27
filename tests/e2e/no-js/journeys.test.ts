import { randomUUID } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { signInAs, upsertMockUser } from "../../helpers/login.ts";
import { expectNoScriptOnlyLinks } from "../../helpers/no-js.ts";
import { expect, test } from "../test.ts";
import { addAuthor } from "../author.ts";
import { publishDraft } from "../draft.ts";

/*
 * The no-JavaScript journeys that need data made with JavaScript (publishing is a JavaScript-only
 * action): reading protocols, public and internal, the published public page, attachments and the
 * draft and stored PDF, paging the list. Each test runs in the `no-js` project (JavaScript off) and
 * in chromium (JavaScript on), so both ways give the same result. Setup runs in a context of its own
 * with JavaScript on.
 */

const DATE = "2026-12-24";
const PDF = Buffer.from("%PDF-1.4 attachment");

/** A part of each protocol: a motion, a list of todos, and an internal part that holds a list of its own. */
const TEXT = [
	"",
	"",
	"## New business",
	"",
	"```motion",
	"---",
	"votes: 5/1/2",
	"---",
	"We buy a new shed.",
	"```",
	"",
	"```todos",
	"```",
	"",
	"````internal",
	"---",
	"title: Staff",
	"---",
	"The pay goes up.",
	"",
	"```todos",
	"status: open",
	"```",
	"````",
	"",
].join("\n");

type Fixture = {
	shortName: string;
	typeName: string;
	draft: string;
	published: string;
};

/** Creates a type open to anonymous readers with a draft and a published protocol, both with an attachment. */
async function makeFixture(
	browser: Browser,
	baseURL: string | undefined,
): Promise<Fixture> {
	const suffix = randomUUID().slice(0, 8);
	const email = `nojs-${suffix}@example.org`;
	await upsertMockUser({ name: `Nina ${suffix}`, email, groups: ["admin"] });
	const context = await browser.newContext({
		baseURL,
		javaScriptEnabled: true,
	});
	const page = await context.newPage();
	await signInAs(page, email);
	const shortName = `n${suffix}`;
	const typeName = `Senate ${suffix}`;
	await page.goto("/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(typeName);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(shortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/);
	const id = new URL(page.url()).pathname.split("/").pop() ?? "";
	await page.getByRole("checkbox", { name: "Read without signing in" }).check();
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(page.getByText("The settings are saved.")).toBeVisible();

	const draft = await draftProtocol(page, id, shortName, "2026-12-23");
	const published = await draftProtocol(page, id, shortName, DATE);
	await publishDraft(page);
	await context.close();
	return { shortName, typeName, draft, published };
}

/** Creates a protocol, uploads a public attachment, compiles a draft; returns its slug. */
async function draftProtocol(
	page: Page,
	typeId: string,
	shortName: string,
	date: string,
): Promise<string> {
	await page.goto("/protocols/new");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption(typeId);
	await page.getByRole("textbox", { name: "Date" }).fill(date);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const slug = `${shortName}-${date}`;
	await expect(page).toHaveURL(new RegExp(`/protocols/${slug}$`));
	const upload = await page.request.post(`/protocols/${slug}/attachments`, {
		multipart: {
			file: { name: "agenda.pdf", mimeType: "application/pdf", buffer: PDF },
			access: "public",
		},
		headers: { accept: "application/json", origin: new URL(page.url()).origin },
	});
	expect(upload.status(), await upload.text()).toBe(201);
	await page.getByRole("button", { name: "Start meeting" }).click();
	await addAuthor(page);
	const source = page.getByRole("textbox", { name: "Protocol source text" });
	await source.click();
	await source.press("Control+End");
	await page.keyboard.insertText(TEXT);
	await expect(
		page.getByText("Connected. All changes are saved."),
	).toBeVisible();
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
	return slug;
}

/** Signs in as an administrator of its own (a plain form flow, with or without JavaScript). */
async function signInAdmin(page: Page) {
	const suffix = randomUUID().slice(0, 8);
	const email = `reader-${suffix}@example.org`;
	await upsertMockUser({ name: `Rea ${suffix}`, email, groups: ["admin"] });
	await signInAs(page, email);
}

let fixture: Fixture;

test.beforeAll(async ({ browser, baseURL }) => {
	// Two drafts, each with an author and an attachment: under six parallel workers the setup took over 120 s.
	test.setTimeout(240_000);
	fixture = await makeFixture(browser, baseURL);
});

test(
	"the public and the internal version of a protocol are read as plain links, with the attachment and the PDFs",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		await signInAdmin(page);
		await page.goto(`/protocols/${fixture.draft}`);
		await expect(page.getByRole("heading", { level: 1 })).toContainText(
			fixture.typeName,
		);
		await expect(
			page.getByText("You are reading the internal version."),
		).toBeVisible();

		// Public version and back, through links.
		await page.getByRole("link", { name: "View the public version" }).click();
		await expect(page).toHaveURL(/version=public/);
		await expect(
			page.getByText("You are reading the public version."),
		).toBeVisible();
		await page.getByRole("link", { name: "View the internal version" }).click();
		await expect(page).not.toHaveURL(/version=public/);

		// The history is a link too.
		await page.getByRole("link", { name: "View history" }).click();
		await expect(page).toHaveURL(/\/history$/);
		await page.goBack();

		await expectNoScriptOnlyLinks(page);
		await expectAccessible();

		// The attachment and the draft PDF are plain links to files.
		const attachment = page.getByRole("link", { name: "agenda", exact: false });
		const href = (await attachment.first().getAttribute("href"))!;
		const file = await page.request.get(href);
		expect(file.status()).toBe(200);
		expect(await file.body()).toEqual(PDF);
		expect(file.headers()["content-disposition"]).toMatch(/agenda/);

		const pdf = await page.request.get(
			(await page
				.getByRole("link", { name: "Download PDF" })
				.first()
				.getAttribute("href"))!,
		);
		expect(pdf.status()).toBe(200);
		expect(pdf.headers()["content-type"]).toBe("application/pdf");
		expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
	},
);

test(
	"a published protocol is read on its public page without signing in, with its stored PDF",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		const path = `/p/${fixture.shortName}/${fixture.published}`;
		await page.goto(path);
		await expect(page.getByRole("heading", { level: 1 })).toContainText(
			fixture.typeName,
		);
		await expect(
			page.getByRole("banner").getByRole("link", { name: "Sign in" }),
		).toBeVisible();
		await expectNoScriptOnlyLinks(page);
		await expectAccessible();

		const link = page.getByRole("link", { name: "Download PDF" });
		await expect(link).toHaveAttribute("href", /export\.pdf$/);
		const first = await page.request.get((await link.getAttribute("href"))!);
		const second = await page.request.get(`${path}/export.pdf`);
		expect(first.status()).toBe(200);
		expect(first.headers()["content-type"]).toBe("application/pdf");
		expect((await first.body()).subarray(0, 4).toString()).toBe("%PDF");
		// The stored PDF is the same file every time.
		expect((await first.body()).equals(await second.body())).toBe(true);
	},
);

test(
	"the blocks of plugins are rendered where a protocol is read, for a visitor without the internal parts",
	{ tag: ["@no-js"] },
	async ({ page, expectAccessible }) => {
		const main = page.getByRole("main");
		await page.goto(`/p/${fixture.shortName}/${fixture.published}`);
		// The motion has its number since the compile. A visitor gets no link into the app.
		const motion = main.getByRole("group", { name: /^Motion M-\d+$/ });
		await expect(motion.getByText("We buy a new shed.")).toBeVisible();
		await expect(motion.getByRole("link")).toHaveCount(0);
		await expect(main.getByRole("group", { name: "Todos" })).toHaveCount(1);
		// Of the internal part there is its public title and nothing else.
		const internal = main.getByRole("group", { name: "Internal part: Staff" });
		await expect(internal).toHaveText("Internal part: Staff");
		await expect(main).not.toContainText("```");
		expect(await page.content()).not.toContain("The pay goes up.");
		await expectAccessible();

		await signInAdmin(page);
		await page.goto(`/protocols/${fixture.published}`);
		await expect(
			motion.getByRole("link", { name: /^Motion M-/ }),
		).toBeVisible();
		await expect(internal.getByText("The pay goes up.")).toBeVisible();
		await expect(internal.getByRole("group", { name: "Todos" })).toBeVisible();
		await expect(main).not.toContainText("```");
		await expectAccessible();
	},
);

test(
	"the protocol list and the dashboard are plain pages with real paging links",
	{ tag: ["@no-js"] },
	async ({ page, request, expectAccessible }) => {
		// More protocols than fit on a page, each of a type of its own.
		const group = `paging-${randomUUID().slice(0, 8)}`;
		for (let i = 0; i < 26; i++) {
			await request.get(`/test/editor-protocol?group=${group}`);
		}
		await signInAdmin(page);

		await page.goto("/");
		await expect(
			page.getByRole("heading", { level: 2, name: "Recent protocols" }),
		).toBeVisible();
		await expectNoScriptOnlyLinks(page);
		await expectAccessible();

		await page.goto("/protocols");
		const pages = page.getByRole("navigation", { name: "Pages" });
		await expect(pages.getByRole("link", { name: "Next" })).toHaveAttribute(
			"href",
			/page=2/,
		);
		await expectNoScriptOnlyLinks(page);
		await pages.getByRole("link", { name: "Next" }).click();
		await expect(page).toHaveURL(/page=2/);
		await expect(
			page.getByRole("navigation", { name: "Pages" }).getByRole("link", {
				name: "Previous",
			}),
		).toHaveAttribute("href", /page=1/);
		await expectAccessible();
	},
);

test(
	"a protocol is deleted from its confirmation page",
	{ tag: ["@no-js"] },
	async ({ page, javaScriptEnabled, expectAccessible }) => {
		await signInAdmin(page);
		const created = await page.request.get("/test/editor-protocol");
		const { slug } = (await created.json()) as { slug: string };
		await page.goto(`/protocols/${slug}`);
		// Without JavaScript the button cannot ask, so it leads to the page; with it, the page is opened directly.
		if (javaScriptEnabled) await page.goto(`/protocols/${slug}/delete`);
		else await page.getByRole("button", { name: "Delete protocol" }).click();
		await expect(page).toHaveURL(new RegExp(`/protocols/${slug}/delete$`));
		await expect(page.getByRole("heading", { level: 1 })).toContainText(
			"Delete Editor",
		);
		await expectNoScriptOnlyLinks(page);
		await expectAccessible();
		await page.getByRole("button", { name: "Delete protocol" }).click();
		await expect(page.getByText("The protocol was deleted.")).toBeVisible();
		expect((await page.request.get(`/protocols/${slug}`)).status()).toBe(404);
	},
);

test(
	"a link that needs JavaScript is caught",
	{ tag: ["@no-js"] },
	async ({ page }) => {
		await page.setContent(
			`<a href="/ok">Plain</a> <a href="#" onclick="download()">Download</a> <a href="javascript:save()">Save</a>`,
		);
		await expect(expectNoScriptOnlyLinks(page)).rejects.toThrow(
			/links that need JavaScript/,
		);
	},
);
