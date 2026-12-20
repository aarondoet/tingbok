import type { RootContent } from "hast";
import { describe, expect, it } from "vitest";
import { createDocsLibrary, type DocFile, pluginDocsHref } from "./library.ts";

const doc = (title: string, order: number, audience: string, body = "") =>
	`---\ntitle: ${title}\norder: ${order}\naudience: ${audience}\n---\n# ${title}\n\n${body}`;
const file = (
	path: string,
	text: string,
	plugin: string | undefined = undefined,
): DocFile => {
	const [locale, page] = path.split("/") as [string, string];
	return { plugin, locale, page, text };
};

/** The addresses of the links of a page, in order. */
function hrefs(nodes: readonly RootContent[]): unknown[] {
	return nodes.flatMap((node) =>
		node.type !== "element"
			? []
			: [
					...(node.tagName === "a" ? [node.properties.href] : []),
					...hrefs(node.children),
				],
	);
}

const files = [
	file("en/webhooks", doc("Webhooks", 20, "admin", "## Events\n\nText")),
	file(
		"de/webhooks",
		doc("Webhooks (de)", 20, "admin", "## Ereignisse\n\nText"),
	),
	file("en/start", doc("Start", 10, "user", "Hello")),
	file("de/start", doc("Anfang", 10, "user", "Hallo")),
	file("en/api", doc("API", 10, "developer")),
	file("en/keys", doc("Keys", 10, "admin")),
];

describe("the groups of the documentation", () => {
	it("lists the pages by audience and order, in the reader's language", () => {
		const library = createDocsLibrary({ files });
		expect(library.groups("de")).toEqual([
			{
				id: "user",
				pages: [{ href: "/docs/start", title: "Anfang", audience: "user" }],
			},
			{
				id: "admin",
				pages: [
					{ href: "/docs/keys", title: "Keys", audience: "admin" },
					{
						href: "/docs/webhooks",
						title: "Webhooks (de)",
						audience: "admin",
					},
				],
			},
			{
				id: "developer",
				pages: [{ href: "/docs/api", title: "API", audience: "developer" }],
			},
		]);
	});

	it("lists the guides by their titles, each plugin's pages by order", () => {
		const library = createDocsLibrary({
			files: [
				file("en/votes", doc("Votes", 10, "user"), "acme:votes"),
				file("en/rates", doc("Rates", 20, "admin"), "acme:budget"),
				file("en/budget", doc("Budget", 10, "user"), "acme:budget"),
			],
		});
		const [plugins, ...rest] = library.groups("en");
		expect(rest).toEqual([]);
		expect(plugins!.pages.map(({ href }) => href)).toEqual([
			"/docs/plugins/acme/budget",
			"/docs/plugins/acme/budget/rates",
			"/docs/plugins/acme/votes",
		]);
	});
});

describe("the pages of the documentation", () => {
	it("gives a page in the reader's language, otherwise in English, otherwise in what it has", () => {
		const library = createDocsLibrary({
			files: [
				...files,
				file("fr/notes", doc("Notes", 10, "user"), "acme:notes"),
			],
		});
		expect(library.page("/docs/start", "de-AT")).toMatchObject({
			title: "Anfang",
			locale: "de",
			audience: "user",
			href: "/docs/start",
		});
		expect(library.page("/docs/api", "de")).toMatchObject({ locale: "en" });
		expect(library.page("/docs/plugins/acme/notes", "de")).toMatchObject({
			locale: "fr",
		});
		expect(library.page("/docs/none", "de")).toBeUndefined();
	});

	it("renders a page once", () => {
		const library = createDocsLibrary({ files });
		expect(library.page("/docs/start", "de")!.nodes).toBe(
			library.page("/docs/start", "de")!.nodes,
		);
	});

	it("makes the page named like the plugin its main page, otherwise its first by order and name", () => {
		expect(pluginDocsHref("acme:budget")).toBe("/docs/plugins/acme/budget");
		const library = createDocsLibrary({
			files: [
				file("en/b", doc("B", 10, "user"), "acme:one"),
				file("en/a", doc("A", 10, "user"), "acme:one"),
				file("en/c", doc("C", 5, "user"), "acme:two"),
				file("en/a", doc("A2", 10, "user"), "acme:two"),
			],
		});
		const title = (href: string) => library.page(href, "en")?.title;
		expect(title("/docs/plugins/acme/one")).toBe("A");
		expect(title("/docs/plugins/acme/one/b")).toBe("B");
		expect(title("/docs/plugins/acme/two")).toBe("C");
		expect(title("/docs/plugins/acme/two/a")).toBe("A2");
	});

	it("puts the generated parts in place, in the page's language, and nothing for an unknown one", () => {
		const withPart = [
			file("en/sheet", doc("S", 1, "user", "<!-- generated:blocks -->")),
			file("de/sheet", doc("S", 1, "user", "<!-- generated:blocks -->")),
		];
		const generated = (part: string, locale: string) =>
			`## ${part} ${locale}\n\nText`;
		const german = createDocsLibrary({ files: withPart, generated }).page(
			"/docs/sheet",
			"de",
		)!;
		// The anchors are those of the English page here as well.
		expect(german.headings).toEqual([
			{ level: 2, text: "blocks de", id: "blocks-en" },
		]);
		expect(
			createDocsLibrary({ files: withPart }).page("/docs/sheet", "de")!.nodes,
		).toEqual([]);
	});
});

describe("the links of a page", () => {
	const linked = (body: string, plugin?: string) =>
		createDocsLibrary({
			files: [
				...files,
				file("en/x", doc("X", 1, "user", `## Here\n\n${body}`), plugin),
				file("de/x", doc("X", 1, "user", `## Hier\n\n${body}`), plugin),
			],
		});

	it("lead to pages and to the anchors every language shares", () => {
		const body =
			"[a](webhooks.md) [b](webhooks.md#ereignisse) [c](#hier) [d](webhooks.md#gone)";
		expect(hrefs(linked(body).page("/docs/x", "de")!.nodes)).toEqual([
			"/docs/webhooks",
			"/docs/webhooks#events",
			"#here",
			"/docs/webhooks#gone",
		]);
	});

	it("lead to the repository for a file that is not a page, and stay as they are otherwise", () => {
		const body =
			"[a](../../README.md) [b](https://example.org) [c](gone.md) [d](/docs/api)";
		expect(hrefs(linked(body).page("/docs/x", "en")!.nodes)).toEqual([
			"https://github.com/aarondoet/tingbok/blob/master/README.md",
			"https://example.org",
			"gone.md",
			"/docs/api",
		]);
	});

	it("of a plugin lead to its own pages only", () => {
		expect(
			hrefs(
				linked("[a](webhooks.md) [b](../x.md) [c](#here)", "acme:x").page(
					"/docs/plugins/acme/x",
					"en",
				)!.nodes,
			),
		).toEqual(["webhooks.md", "../x.md", "#here"]);
	});
});

describe("the search index", () => {
	it("has an entry for each section of every page, in the order of the navigation", () => {
		expect(createDocsLibrary({ files }).searchIndex("de")).toEqual([
			{
				href: "/docs/start",
				page: "Anfang",
				heading: undefined,
				text: "Hallo",
			},
			{
				href: "/docs/webhooks#events",
				page: "Webhooks (de)",
				heading: "Ereignisse",
				text: "Text",
			},
		]);
	});
});
