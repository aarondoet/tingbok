import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../tests/helpers/axe.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import DocArticle from "./DocArticle.svelte";
import { createDocsLibrary } from "./library.ts";

const page = (body: string, audience = "admin") =>
	createDocsLibrary({
		files: [
			{
				locale: "en",
				page: "webhooks",
				text: `---\ntitle: Webhooks\norder: 1\naudience: ${audience}\n---\n# Webhooks\n\n${body}`,
			},
		],
	}).page("/docs/webhooks", "en")!;

const BODY =
	"Intro with `code` and a [link](https://example.org).\n\n## Events\n\n| Name | Use |\n| --- | --- |\n| a | b |\n\n### Detail\n\n```\ncode\n```\n\n## Signing\n\n- one\n- two\n";

describe("DocArticle in English", () => {
	useLocale("en");

	it("shows the title, who the page is for, its sections and its text", async () => {
		const screen = await render(DocArticle, { doc: page(BODY), locale: "en" });
		await expect
			.element(screen.getByRole("heading", { level: 1 }))
			.toHaveTextContent("Webhooks");
		await expect
			.element(screen.getByText("For administrators and operators"))
			.toBeVisible();
		const contents = screen.getByRole("navigation", { name: "On this page" });
		await contents.getByText("On this page").click();
		const links = contents.getByRole("link").elements();
		expect(links.map((link) => link.getAttribute("href"))).toEqual([
			"#events",
			"#signing",
		]);
		expect(
			screen
				.getByRole("heading", { level: 2, name: "Signing" })
				.element()
				.getAttribute("id"),
		).toBe("signing");
		await expect.element(screen.getByRole("table")).toBeVisible();
		expect(screen.getByRole("article").element().hasAttribute("lang")).toBe(
			false,
		);
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it.each([
		["user", "For everyone who uses Tingbok"],
		["developer", "For developers"],
	])("names the audience %s", async (audience, label) => {
		const screen = await render(DocArticle, {
			doc: page("Text", audience),
			locale: "en",
		});
		await expect.element(screen.getByText(label)).toBeVisible();
	});

	it("has no list of sections for a page with one", async () => {
		const screen = await render(DocArticle, {
			doc: page("## Only\n\nText"),
			locale: "en",
		});
		expect(screen.getByRole("navigation").elements()).toHaveLength(0);
	});
});

describe("DocArticle in German", () => {
	useLocale("de");

	it("marks the language of a page that is not translated", async () => {
		const screen = await render(DocArticle, { doc: page(BODY), locale: "de" });
		await expect
			.element(screen.getByRole("article"))
			.toHaveAttribute("lang", "en");
		await expect
			.element(screen.getByText("Für Administration und Betrieb"))
			.toHaveAttribute("lang", "de");
		await expect
			.element(screen.getByRole("navigation", { name: "Auf dieser Seite" }))
			.toHaveAttribute("lang", "de");
	});
});
