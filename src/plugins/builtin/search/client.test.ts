import { describe, expect, it, vi } from "vitest";
import { searchEntry } from "./schema.ts";

vi.mock("./i18n.gen.js", () => ({
	m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));

// The components have their own component tests in the browser; the entry only registers them.
for (const component of [
	"PublicSearchField",
	"SearchAdminPanel",
	"SearchField",
	"SearchPage",
	"TypeSettings",
]) {
	vi.doMock(`./${component}.svelte`, () => ({ default: {} }));
}

describe("the search client registrations", () => {
	it("registers the search page for both sites, the navigation item, the fields, the section of the type form and the admin panel", async () => {
		const ui = {
			route: vi.fn(),
			navItem: vi.fn(),
			slot: vi.fn(),
			settingsPanel: vi.fn(),
		};
		const { default: client } = await import("./client.ts");
		await (client as unknown as { setup(ctx: { ui: unknown }): unknown }).setup(
			{
				ui,
			},
		);
		expect(ui.route).toHaveBeenCalledTimes(1);
		expect(ui.route.mock.calls[0]?.[0]).toBe("/");
		expect(ui.route.mock.calls[0]?.[2]).toMatchObject({ public: true });
		expect(ui.navItem).toHaveBeenCalledWith(
			expect.objectContaining({ href: "/x/builtin/search" }),
		);
		expect(ui.slot).toHaveBeenCalledWith("nav.main", expect.anything(), {
			order: 40,
		});
		expect(ui.slot).toHaveBeenCalledWith("public.header", expect.anything(), {
			order: 40,
		});
		expect(ui.slot).toHaveBeenCalledWith(
			"type.form.section",
			expect.anything(),
			{ order: 70 },
		);
		expect(ui.settingsPanel).toHaveBeenCalledWith("admin", expect.anything());
	});
});

describe("the search entry's text vector", () => {
	it("weights the title, the headings and the body in its own configuration", () => {
		const generated = searchEntry.tsv.generated as unknown as {
			as: (() => { queryChunks: unknown[] }) | { queryChunks: unknown[] };
		};
		const expression =
			typeof generated.as === "function" ? generated.as() : generated.as;
		const text = JSON.stringify(expression.queryChunks);
		expect(text).toContain("setweight");
		expect(text).toContain("'A'");
		expect(text).toContain("'B'");
		expect(text).toContain("'C'");
	});
});
