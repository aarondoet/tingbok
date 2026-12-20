import { beforeEach, describe, expect, it, vi } from "vitest";
import { HELP_TOPICS } from "#lib/docs/help.ts";
import { ruleHelpHref } from "#lib/editor/diagnostics/help.ts";
import { builtInIds } from "#lib/plugin-runtime/bundled.ts";
import { CORE_RULES } from "#lib/syntax/rules.ts";
import { liveSyntaxRegistry } from "#lib/plugin-runtime/syntax.ts";

const state = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("#lib/plugin-runtime/instance.ts", () => ({
	activePluginIds: () => state.ids,
	registrations: { identityAssignOf: () => undefined },
}));

const { docsLibrary } = await import("./index.ts");

/** Whether a page of the library has the section an address names. */
function reaches(href: string, locale: string): boolean {
	const [path, anchor] = href.split("#") as [string, string?];
	const page = docsLibrary().page(path, locale);
	return (
		page !== undefined &&
		(anchor === undefined || page.headings.some(({ id }) => id === anchor))
	);
}

describe("docsLibrary", () => {
	beforeEach(() => {
		state.ids = [];
	});

	it("has core's pages in English and German, and no guide without plugins", () => {
		expect(docsLibrary().page("/docs/webhooks", "de")).toMatchObject({
			locale: "de",
		});
		expect(docsLibrary().page("/docs/webhooks", "en")).toMatchObject({
			locale: "en",
		});
		expect(
			docsLibrary()
				.groups("en")
				.map(({ id }) => id),
		).toEqual(["user", "admin", "developer"]);
	});

	it("follows the plugins that run, and is kept while they stay the same", () => {
		const before = docsLibrary();
		expect(docsLibrary()).toBe(before);
		expect(before.page("/docs/plugins/builtin/todos", "en")).toBeUndefined();
		state.ids = ["builtin:todos"];
		const after = docsLibrary();
		expect(after).not.toBe(before);
		expect(after.page("/docs/plugins/builtin/todos", "en")).toBeDefined();
		expect(after.page("/docs/plugins/builtin/mail", "en")).toBeUndefined();
	});

	it.each(["en", "de"])(
		"describes the syntax of the plugins that run in the cheat sheet (%s)",
		(locale) => {
			const texts = () =>
				docsLibrary()
					.page("/docs/cheat-sheet", locale)!
					.headings.map(({ text }) => text);
			expect(texts()).toContain("internal");
			expect(texts()).not.toContain("motion");
			state.ids = [...builtInIds()];
			expect(texts()).toEqual(
				expect.arrayContaining(["internal", "motion", "todo", "meeting"]),
			);
		},
	);

	it("links a block type to the guide of its plugin", () => {
		state.ids = ["builtin:motions"];
		const section = docsLibrary()
			.searchIndex("en")
			.find(
				({ href, heading }) =>
					href.startsWith("/docs/cheat-sheet") && heading === "motion",
			);
		expect(section!.text).toContain("Motions");
		const nodes = JSON.stringify(
			docsLibrary().page("/docs/cheat-sheet", "en")!.nodes,
		);
		expect(nodes).toContain('"/docs/plugins/builtin/motions"');
	});

	it.each(["en", "de"])(
		"has every section the help links and the diagnostics lead to (%s)",
		(locale) => {
			state.ids = [...builtInIds()];
			const pluginRules = liveSyntaxRegistry().registrations.flatMap(
				({ contribution }) => contribution.lintRules ?? [],
			);
			expect(pluginRules).not.toEqual([]);
			const links = [
				...Object.values(HELP_TOPICS),
				...[...CORE_RULES, ...pluginRules].map(({ id }) => ruleHelpHref(id)),
			];
			expect(links.filter((href) => !reaches(href, locale))).toEqual([]);
		},
	);
});
