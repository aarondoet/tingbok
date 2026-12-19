import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_printer_", Object.keys(en)),
);

// The components have their own component tests in the browser; the entry only registers them.
for (const component of ["JobsPage", "PrintButton", "PrinterAdmin"]) {
	vi.doMock(`./${component}.svelte`, () => ({ default: {} }));
}

describe("the client entry", () => {
	it("adds the print button to the protocol toolbar, the jobs page and its navigation item, and the administration", async () => {
		const slots: { name: string; order?: number }[] = [];
		const routes: { path: string; title: unknown }[] = [];
		const navItems: {
			label: unknown;
			href: string;
			order?: number;
			when?: () => boolean;
		}[] = [];
		const panels: { scope: string }[] = [];
		const entry = (await import("./client.ts")).default;
		await entry.setup({
			ui: {
				slot: (
					name: string,
					_component: unknown,
					options?: { order?: number },
				) => slots.push({ name, order: options?.order }),
				route: (
					path: string,
					_component: unknown,
					options?: { title?: unknown },
				) => routes.push({ path, title: options?.title }),
				navItem: (item: {
					label: unknown;
					href: string;
					order?: number;
					when?: () => boolean;
				}) => navItems.push(item),
				settingsPanel: (scope: string) => panels.push({ scope }),
			},
			availability: (name: string) => () => name === "jobs",
		} as never);
		expect(slots).toEqual([{ name: "protocol.toolbar", order: 10 }]);
		expect(routes.map((route) => route.path)).toEqual(["/jobs"]);
		expect(routes[0]!.title).toBeDefined();
		expect(navItems.map((item) => item.href)).toEqual([
			"/x/builtin/printer/jobs",
		]);
		// The link shows while the server says the user may print.
		expect(navItems[0]!.when!()).toBe(true);
		expect(panels).toEqual([{ scope: "admin" }]);
	});
});
