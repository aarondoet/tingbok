import { describe, expect, it } from "vitest";
import { checkDocs, REQUIRED_PAGES } from "./check.ts";
import type { DocFile } from "./library.ts";

const text = (
	body = "# T\n",
	frontMatter = "title: T\norder: 1\naudience: user",
) => `---\n${frontMatter}\n---\n${body}`;
const both = (
	page: string,
	en = text(),
	de = en,
	plugin?: string,
): DocFile[] => [
	{ plugin, locale: "en", page, text: en },
	{ plugin, locale: "de", page, text: de },
];
const check = (files: DocFile[], plugins: string[] = []) =>
	checkDocs(files, { plugins, required: ["a"] });

describe("checkDocs", () => {
	it("passes a complete documentation", () => {
		expect(
			check(
				[...both("a"), ...both("todos", text(), text(), "builtin:todos")],
				["builtin:todos"],
			),
		).toEqual([]);
	});

	it.each([
		["German", "en", "de"],
		["English", "de", "en"],
	])("fails on a page missing in %s", (_name, present, missing) => {
		expect(check([{ locale: present, page: "a", text: text() }])).toEqual([
			`core ${missing}/a.md is missing`,
		]);
		expect(
			check([
				...both("a"),
				{
					plugin: "builtin:todos",
					locale: present,
					page: "todos",
					text: text(),
				},
			]),
		).toEqual([`builtin:todos ${missing}/todos.md is missing`]);
	});

	it("fails on a page the documentation must have, and on a plugin without a guide", () => {
		expect(check([], ["builtin:todos"])).toEqual([
			"core: the page a.md is missing",
			"builtin:todos: the plugin has no guide",
		]);
		expect(checkDocs([], { plugins: [] })).toHaveLength(REQUIRED_PAGES.length);
	});

	it("fails on a front matter that is incomplete or differs between the languages", () => {
		expect(check(both("a", text("# T\n", "title: T\norder: 1")))).toEqual([
			'core en/a.md: the front-matter key "audience" is missing or invalid',
			'core de/a.md: the front-matter key "audience" is missing or invalid',
		]);
		expect(
			check(
				both("a", text(), text("# T\n", "title: T\norder: 2\naudience: admin")),
			),
		).toEqual([
			'core de/a.md: "order" differs from the English page',
			'core de/a.md: "audience" differs from the English page',
		]);
	});

	it("fails on other headings or generated parts than the English page", () => {
		expect(
			check(
				both(
					"a",
					text("## One\n\n<!-- generated:block-types -->"),
					text("### Eins\n"),
				),
			),
		).toEqual([
			"core de/a.md: the headings differ from the English page (1 and 1, or other levels)",
			"core de/a.md: the generated parts differ from the English page",
		]);
	});

	it("accepts links to pages, sections, routes and other sites", () => {
		const en = text(
			"## One\n\n[a](b.md) [b](b.md#two) [c](#one) [d](/docs/api) [e](/docs/b#two) [f](https://example.org) [g](/docs)",
		);
		const de = text(
			"## Eins\n\n[a](b.md) [b](b.md#zwei) [c](#eins) [d](/docs/api) [e](/docs/b#two) [f](https://example.org) [g](/docs)",
		);
		expect(
			check([
				...both("a", en, de),
				...both("b", text("## Two"), text("## Zwei")),
			]),
		).toEqual([]);
	});

	it("fails on links that lead nowhere", () => {
		const links = "[a](gone.md) [b](#gone) [c](/docs/gone) [d](/docs/a#gone)";
		expect(check(both("a", text(links)))).toEqual(
			["en", "de"].flatMap((locale) =>
				["gone.md", "#gone", "/docs/gone", "/docs/a#gone"].map(
					(href) => `core ${locale}/a.md: broken link ${href}`,
				),
			),
		);
	});
});
