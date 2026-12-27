import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { loginAs } from "../helpers/login.ts";
import { addAuthor, startMeeting } from "./author.ts";
import { publishDraft } from "./draft.ts";
import { sweep } from "./sweep.ts";
import {
	PLUGIN_PAGES,
	ROUTE_PAGES,
	type SweepData,
	type SweepPage,
} from "./sweep-routes.ts";
import { expect, test } from "./test.ts";

/*
 * The accessibility sweep: every page of `sweep-routes.ts` in English and German, in the light and the dark
 * theme, with a mouse and with touch (`sweep.ts`). The pages that work without JavaScript are swept in the
 * no-js project too, as the server rendered them.
 */

const LOCALES = [
	{ locale: "en", browser: "en-GB" },
	{ locale: "de", browser: "de-DE" },
] as const;

const TEXT = [
	"",
	"",
	"## Old business",
	"",
	"See [the plan](https://example.org/plan) for the details.",
	"",
	"- [ ] Paint the shed {due=2999-03-01}",
	"",
	"### The shed",
	"",
	"```motion",
	"---",
	"votes: 5/1/2",
	"---",
	"We buy a new shed.",
	"```",
	"",
	"```internal",
	"The price is still open.",
	"```",
	"",
].join("\n");

/** The published protocol has a block of each plugin that shows its blocks where a protocol is read. */
const PUBLISHED_TEXT = [
	"",
	"",
	"## Welcome",
	"",
	"```motion",
	"---",
	"status: accepted",
	"votes: 5/1/2",
	"---",
	"We paint the shed green.",
	"```",
	"",
	"```todos",
	"```",
	"",
	"```meeting",
	"date: 2999-03-01 19:00",
	"title: Budget",
	"agenda: [Figures]",
	"```",
	"",
	"```internal",
	"---",
	"title: Staff",
	"---",
	"The pay goes up.",
	"```",
	"",
].join("\n");

const suffix = randomUUID().slice(0, 8);
/** The administrator of a language: the first sign-in sets a user's language for good. */
const admin = (locale: string) => ({
	name: `Swea Sweep ${locale} ${suffix}`,
	email: `sweep-${locale}-${suffix}@example.org`,
	groups: ["admin"],
});

/** Opens a page and waits until it is hydrated, which would undo what was typed before. */
async function open(page: Page, path: string): Promise<void> {
	await page.goto(path);
	await expect(page.locator("html")).toHaveAttribute("data-hydrated", "");
}

/** Creates a protocol of the type with an attachment, writes `text` and compiles a draft; returns its slug. */
async function draft(
	page: Page,
	type: Pick<SweepData, "typeId" | "typeShortName">,
	date: string,
	text: string,
): Promise<string> {
	await open(page, "/protocols/new");
	await page
		.getByRole("combobox", { name: "Meeting type" })
		.selectOption(type.typeId);
	await page.getByRole("textbox", { name: "Date" }).fill(date);
	await page.getByRole("button", { name: "Create protocol" }).click();
	const slug = `${type.typeShortName}-${date}`;
	await expect(page).toHaveURL(new RegExp(`/protocols/${slug}$`));
	const upload = await page.request.post(`/protocols/${slug}/attachments`, {
		multipart: {
			file: {
				name: "agenda.pdf",
				mimeType: "application/pdf",
				buffer: Buffer.from("%PDF-1.4 attachment"),
			},
			access: "public",
		},
		headers: { accept: "application/json", origin: new URL(page.url()).origin },
	});
	expect(upload.status(), await upload.text()).toBe(201);
	await startMeeting(page);
	await addAuthor(page);
	const source = page.getByRole("textbox", { name: "Protocol source text" });
	await source.click();
	await source.press("Control+End");
	await page.keyboard.insertText(text);
	await expect(
		page.getByText("Connected. All changes are saved."),
	).toBeVisible();
	await page.getByRole("button", { name: "Compile draft" }).click();
	await expect(page.getByText("Draft", { exact: true }).first()).toBeVisible();
	return slug;
}

/**
 * Creates a type anonymous visitors may read, with the two protocols of `SweepData`. The names are new at each
 * call: a worker that takes a second part of this file runs `beforeAll` again, in the same module.
 */
async function makeData(page: Page): Promise<SweepData> {
	const id = randomUUID().slice(0, 8);
	await loginAs(page, admin("en"));
	await open(page, "/admin/templates");
	await page.getByRole("textbox", { name: "Name" }).fill(`Sweep ${id}`);
	await page.getByRole("button", { name: "Create template" }).click();
	// The creation navigates after the server answers; under parallel load that can exceed the default five seconds.
	await expect(page).toHaveURL(/\/admin\/templates\/[0-9a-f-]{36}$/, {
		timeout: 15_000,
	});
	const template = new URL(page.url()).pathname.split("/").pop()!;

	const typeShortName = `w${id}`;
	await open(page, "/meeting-types/new");
	await page
		.getByRole("textbox", { name: "Name (required)", exact: true })
		.fill(`Sweep ${id}`);
	await page
		.getByRole("textbox", { name: "Short name (required)", exact: true })
		.fill(typeShortName);
	await page.getByRole("button", { name: "Create meeting type" }).click();
	await expect(page).toHaveURL(/\/meeting-types\/[0-9a-f-]{36}$/, {
		timeout: 15_000,
	});
	const typeId = new URL(page.url()).pathname.split("/").pop()!;
	await page.getByRole("checkbox", { name: "Read without signing in" }).check();
	await page.getByRole("button", { name: "Save settings" }).click();
	await expect(page.getByText("The settings are saved.")).toBeVisible();

	const type = { typeId, typeShortName };
	const published = await draft(page, type, "2026-12-24", PUBLISHED_TEXT);
	await publishDraft(page);
	const draftSlug = await draft(page, type, "2026-12-23", TEXT);
	// The compile numbers the todo and the motion in a job after the click; the plugins index one protocol after
	// the other, so with many workers starting at once the last one waits for the rest.
	const numberOf = async (plugin: string) => {
		const link = page.locator(`main a[href^="/x/builtin/${plugin}/"]`).first();
		await expect(async () => {
			await page.reload();
			await expect(link).toBeAttached({ timeout: 3_000 });
		}).toPass({ timeout: 150_000 });
		return (await link.getAttribute("href"))!.split("/").pop()!;
	};
	return {
		...type,
		template,
		published,
		draft: draftSlug,
		todo: await numberOf("todos"),
		motion: await numberOf("motions"),
	};
}

test.describe.configure({ mode: "parallel" });

let data: SweepData;

test.beforeAll(async ({ browser, baseURL }) => {
	test.setTimeout(360_000);
	const context = await browser.newContext({
		baseURL,
		locale: "en-GB",
		javaScriptEnabled: true,
	});
	data = await makeData(await context.newPage());
	await context.close();
});

const pages: SweepPage[] = [
	...Object.values(ROUTE_PAGES),
	...Object.values(PLUGIN_PAGES),
].flat();

for (const { locale, browser } of LOCALES) {
	test.describe(`in ${locale}`, () => {
		test.use({ locale: browser });

		for (const entry of pages) {
			test(
				`${entry.name} is accessible in both themes, with mouse and touch`,
				{ tag: entry.noJs ? ["@no-js"] : [] },
				async ({ page, javaScriptEnabled }) => {
					// Five axe runs; the long pages take a second each.
					test.setTimeout(60_000);
					if (!entry.anonymous) await loginAs(page, admin(locale));
					const response = await page.goto(
						typeof entry.path === "string" ? entry.path : entry.path(data),
					);
					expect(response?.status()).toBe(entry.status ?? 200);
					await expect(page.locator("html")).toHaveAttribute("lang", locale);
					if (javaScriptEnabled) {
						await expect(page.locator("html")).toHaveAttribute(
							"data-hydrated",
							"",
						);
						await entry.prepare?.(page);
						// The plugins' pages and widgets load their data after hydration.
						await page.waitForLoadState("networkidle");
					}
					await sweep(page);
				},
			);
		}
	});
}
