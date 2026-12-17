import { describe, expect, it, vi } from "vitest";
import client from "./client.ts";
import { searchEntry } from "./schema.ts";

vi.mock("./i18n.gen.js", () => ({
	m: new Proxy({}, { get: (_target, key) => () => String(key) }),
}));

describe("the search client registrations", () => {
	it("registers the search page for both sites, the navigation item, the fields and the admin panel", async () => {
		const ui = {
			route: vi.fn(),
			navItem: vi.fn(),
			slot: vi.fn(),
			settingsPanel: vi.fn(),
		};
		await (client as unknown as { setup(ctx: { ui: unknown }): unknown }).setup(
			{
				ui,
			},
		);
		expect(ui.route).toHaveBeenCalledTimes(2);
		expect(ui.route.mock.calls[0]?.[0]).toBe("/");
		expect(ui.route.mock.calls[1]?.[2]).toMatchObject({ public: true });
		expect(ui.navItem).toHaveBeenCalledWith(
			expect.objectContaining({ href: "/x/builtin/search" }),
		);
		expect(ui.slot).toHaveBeenCalledWith("nav.main", expect.anything(), {
			order: 40,
		});
		expect(ui.slot).toHaveBeenCalledWith("public.header", expect.anything(), {
			order: 40,
		});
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
