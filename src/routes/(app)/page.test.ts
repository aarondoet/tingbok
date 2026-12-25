import { render } from "svelte/server";
import { expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import Page from "./+page.svelte";
import { load } from "./+page.ts";
import { load as loadServer } from "./+page.server.ts";

vi.mock("#lib/server/seo/index.ts", () => ({
	appPageSeo: async (page: string, input: object) => ({ page, ...input }),
}));

useLocale("en");

const row = {
	id: "1",
	slug: "board-2026-12-24",
	status: "planned",
	typeName: "Board",
	typeShortName: "board",
	hasInternal: false,
	date: "2026-12-24",
};

it("gives the start page its title and keeps the server data", () => {
	const data = load({ data: { upcoming: [], recent: [] } } as never) as {
		title: () => string;
		upcoming: unknown[];
	};
	expect(data.title()).toBe("Home");
	expect(data.upcoming).toEqual([]);
});

it("shows no protocols to a visitor who is not signed in, and gives the page its head", async () => {
	expect(
		await loadServer({
			locals: { i18n: { locale: "en" } },
			url: new URL("http://localhost/"),
		} as never),
	).toEqual({
		upcoming: [],
		recent: [],
		seo: { page: "start", locale: "en", path: "/" },
	});
});

it("renders its heading and the empty lists on the server", () => {
	const { body } = render(Page, {
		props: { data: { upcoming: [], recent: [] } } as never,
	});
	const text = body.replaceAll(/<!--.*?-->/g, "");
	expect(text).toMatch(/<h1 [^>]*>Home<\/h1>/);
	expect(text).toContain("No upcoming meetings.");
	expect(text).toContain("No recent protocols.");
});

it("renders the protocols as links", () => {
	const { body } = render(Page, {
		props: { data: { upcoming: [row], recent: [] } } as never,
	});
	expect(body).toContain('href="/protocols/board-2026-12-24"');
	expect(body).toContain("Planned");
});
