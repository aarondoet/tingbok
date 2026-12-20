/** The loads of the documentation pages: which page, search and index a request gets. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";

const library = vi.hoisted(() => ({ page: vi.fn(), searchIndex: vi.fn() }));
vi.mock("#lib/server/docs/index.ts", () => ({ docsLibrary: () => library }));

import { load as corePage } from "./[page]/+page.server.ts";
import { load as corePageData } from "./[page]/+page.ts";
import { load as overview } from "./+page.ts";
import { load as api } from "./api/+page.ts";
import { GET } from "./index.json/+server.ts";
import { load as pluginPage } from "./plugins/[ns]/[name]/[[page]]/+page.server.ts";
import { load as pluginPageData } from "./plugins/[ns]/[name]/[[page]]/+page.ts";
import { load as search } from "./search/+page.server.ts";
import { load as searchData } from "./search/+page.ts";

useLocale("en");

const locals = { i18n: { locale: "de" } };
const DOC = { title: "Webhooks" };
const titleOf = (data: unknown) => (data as { title: () => string }).title();

beforeEach(() => {
	library.page.mockReset().mockReturnValue(DOC);
	library.searchIndex
		.mockReset()
		.mockReturnValue([{ href: "/docs/a", page: "A", text: "word" }]);
});

describe("a page", () => {
	it("of core is found by its name, in the reader's language", () => {
		expect(corePage({ params: { page: "webhooks" }, locals } as never)).toEqual(
			{ doc: DOC },
		);
		expect(library.page).toHaveBeenCalledWith("/docs/webhooks", "de");
	});

	it("of a plugin is found by the plugin, and by its name when it has one", () => {
		const params = { ns: "acme", name: "budget" };
		expect(pluginPage({ params, locals } as never)).toEqual({ doc: DOC });
		expect(library.page).toHaveBeenCalledWith(
			"/docs/plugins/acme/budget",
			"de",
		);
		void pluginPage({ params: { ...params, page: "rates" }, locals } as never);
		expect(library.page).toHaveBeenLastCalledWith(
			"/docs/plugins/acme/budget/rates",
			"de",
		);
	});

	it("that does not exist is not found", () => {
		library.page.mockReturnValue(undefined);
		expect(() =>
			corePage({ params: { page: "gone" }, locals } as never),
		).toThrow(expect.objectContaining({ status: 404 }));
		expect(() =>
			pluginPage({ params: { ns: "a", name: "b" }, locals } as never),
		).toThrow(expect.objectContaining({ status: 404 }));
	});
});

describe("the search", () => {
	const run = (query: string) =>
		search({
			url: new URL(`http://localhost/docs/search${query}`),
			locals,
		} as never) as { query: string; hits: unknown[] };

	it("finds sections in the reader's language", () => {
		expect(run("?q=word")).toEqual({
			query: "word",
			hits: [expect.objectContaining({ href: "/docs/a" })],
		});
		expect(library.searchIndex).toHaveBeenCalledWith("de");
	});

	it("has no hits without a query and cuts a long one", () => {
		expect(run("")).toEqual({ query: "", hits: [] });
		expect(run(`?q=${"x".repeat(500)}`).query).toHaveLength(200);
	});

	it.each([
		["?locale=de", "de"],
		["?locale=de-at", "de-AT"],
		["", "en"],
		["?locale=!!", "en"],
	])("gives the index for %j in %s", async (query, locale) => {
		const response = await GET({
			url: new URL(`http://localhost/docs/index.json${query}`),
		} as never);
		expect(library.searchIndex).toHaveBeenCalledWith(locale);
		expect(await response.json()).toHaveLength(1);
	});
});

it("titles every page", () => {
	const data = { doc: DOC, groups: [], hits: [], query: "" };
	expect(titleOf(corePageData({ data } as never))).toBe("Webhooks");
	expect(titleOf(pluginPageData({ data } as never))).toBe("Webhooks");
	expect(titleOf(overview({} as never))).toBe("Documentation");
	expect(titleOf(api({ data } as never))).toBe("REST API");
	expect(titleOf(searchData({ data } as never))).not.toBe("");
	expect(api({ data } as never)).toMatchObject({ groups: [] });
});
