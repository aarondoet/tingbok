import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_retention_", Object.keys(en)),
);

// The page has its own component tests in the browser; the entry only registers it.
vi.doMock("./RetentionPage.svelte", () => ({ default: {} }));

describe("the client entry", () => {
	it("adds the page, and its link for those who may use it", async () => {
		const routes: string[] = [];
		const items: { href: string; when: unknown }[] = [];
		const entry = (await import("./client.ts")).default;
		await entry.setup({
			ui: {
				route: (path: string) => routes.push(path),
				navItem: (item: { href: string; when: unknown }) => items.push(item),
			},
			availability: (name: string) => ({ availability: name }),
		} as never);
		expect(routes).toEqual(["/"]);
		expect(items).toEqual([
			expect.objectContaining({
				href: "/x/builtin/retention",
				when: { availability: "manage" },
			}),
		]);
	});
});
