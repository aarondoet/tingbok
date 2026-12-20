import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { forEachPointer } from "../../../tests/helpers/pointer.ts";
import DocsSearch from "./DocsSearch.svelte";

const index = [
	{ href: "/docs/webhooks", page: "Webhooks", text: "Send events." },
	{
		href: "/docs/webhooks#signing",
		page: "Webhooks",
		heading: "Signing",
		text: "Each request is signed.",
	},
	...Array.from({ length: 12 }, (_, i) => ({
		href: `/docs/many#${i}`,
		page: "Many",
		heading: `Part ${i}`,
		text: "repeated",
	})),
];

/** Answers the requests for the index; anything else goes to the browser. */
function serveIndex(answer: () => Response = () => Response.json(index)) {
	const real = globalThis.fetch;
	const requests: string[] = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = String(input);
		if (!url.startsWith("/docs/index.json")) return real(input, init);
		requests.push(url);
		return answer();
	});
	return requests;
}

/** The line with the number of results takes no space while it is empty. */
function expectNoStatus(container: Element) {
	const status = container.querySelector('[role="status"]')!;
	expect(status.textContent).toBe("");
	expect(getComputedStyle(status).display).toBe("none");
}

afterEach(() => vi.restoreAllMocks());

describe("DocsSearch in English", () => {
	useLocale("en");

	it("loads the index once, when the field is first used", async () => {
		const requests = serveIndex();
		const screen = await render(DocsSearch, { locale: "de" });
		expect(requests).toEqual([]);
		const field = screen.getByRole("searchbox", {
			name: "Search the documentation",
		});
		await field.click();
		await userEvent.tab();
		await field.click();
		expect(requests).toEqual(["/docs/index.json?locale=de"]);
	});

	it("shows and announces the results while the reader types", async () => {
		serveIndex();
		const screen = await render(DocsSearch, { locale: "en" });
		await screen.getByRole("searchbox").fill("signed");
		await expect
			.element(screen.getByRole("link", { name: "Webhooks: Signing" }))
			.toHaveAttribute("href", "/docs/webhooks#signing");
		await expect
			.element(screen.getByText("Each request is signed."))
			.toBeVisible();
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("1 section found.");
		await expectNoAxeViolationsInBothThemes(screen.container);

		await screen.getByRole("searchbox").fill("zebra");
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("Nothing found.");
		expect(screen.getByRole("link").elements()).toHaveLength(0);

		await screen.getByRole("searchbox").fill("  ");
		expectNoStatus(screen.container);
	});

	it("shows at most eight results below the field", async () => {
		serveIndex();
		const screen = await render(DocsSearch, { locale: "en" });
		await screen.getByRole("searchbox").fill("repeated");
		await expect.element(screen.getByText("Many: Part 0")).toBeVisible();
		expect(screen.getByRole("link").elements()).toHaveLength(8);
	});

	it.each([
		["an error response", () => new Response(null, { status: 503 })],
		[
			"a failed request",
			(): Response => {
				throw new TypeError("offline");
			},
		],
	])("tries again at the next use after %s", async (_name, failure) => {
		let fails = true;
		const requests = serveIndex(() =>
			fails ? failure() : Response.json(index),
		);
		const screen = await render(DocsSearch, { locale: "en" });
		const field = screen.getByRole("searchbox");
		await field.fill("signed");
		await vi.waitFor(() => expect(requests).toHaveLength(1));
		expectNoStatus(screen.container);
		fails = false;
		await userEvent.tab();
		await field.click();
		await expect
			.element(screen.getByRole("link", { name: "Webhooks: Signing" }))
			.toBeVisible();
		expect(requests).toHaveLength(2);
	});

	it("keeps the results page's query without repeating its results", async () => {
		serveIndex();
		const screen = await render(DocsSearch, { locale: "en", query: "signed" });
		const field = screen.getByRole("searchbox");
		await expect.element(field).toHaveValue("signed");
		await field.click();
		await field.fill("signe");
		await expect.element(screen.getByRole("link")).toBeVisible();
		await field.fill("signed");
		expectNoStatus(screen.container);
		expect(screen.getByRole("link").elements()).toHaveLength(0);
	});

	it("is a form that opens the results page", async () => {
		const screen = await render(DocsSearch, { locale: "en" });
		const form = screen.container.querySelector("form")!;
		expect(form.getAttribute("action")).toBe("/docs/search");
		expect(form.method).toBe("get");
		expect(screen.getByRole("searchbox").element().getAttribute("name")).toBe(
			"q",
		);
		expect(
			screen.getByRole("button", { name: "Search" }).element(),
		).toHaveProperty("type", "submit");
	});

	it("has targets large enough for each pointer", async () => {
		await forEachPointer(async (mode) => {
			serveIndex();
			const screen = await render(DocsSearch, { locale: "en" });
			await screen.getByRole("searchbox").fill("signed");
			const link = screen.getByRole("link", { name: "Webhooks: Signing" });
			await expect.element(link).toBeVisible();
			for (const target of [link, screen.getByRole("button")]) {
				expect(
					target.element().getBoundingClientRect().height,
				).toBeGreaterThanOrEqual(mode === "fine" ? 24 : 44);
			}
			screen.unmount();
		});
	});
});

describe("DocsSearch in German", () => {
	useLocale("de");

	it("is translated", async () => {
		serveIndex();
		const screen = await render(DocsSearch, { locale: "de" });
		await screen
			.getByRole("searchbox", { name: "Dokumentation durchsuchen" })
			.fill("signed");
		await expect
			.element(screen.getByRole("status"))
			.toHaveTextContent("1 Abschnitt gefunden.");
	});
});
