import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/english.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_mail_", Object.keys(en)),
);

// The components have their own component tests in the browser; the entry only registers them.
vi.doMock("./MailAdmin.svelte", () => ({ default: {} }));
vi.doMock("./TypeSettings.svelte", () => ({ default: {} }));

describe("the client entry", () => {
	it("adds the delivery log and the test mail to the administration, a section to the type form, and nothing else", async () => {
		const panels: { scope: string }[] = [];
		const slots: unknown[] = [];
		const routes: unknown[] = [];
		const navItems: unknown[] = [];
		const entry = (await import("./client.ts")).default;
		await entry.setup({
			ui: {
				settingsPanel: (scope: string) => panels.push({ scope }),
				slot: (name: string) => slots.push(name),
				route: (path: string) => routes.push(path),
				navItem: (item: unknown) => navItems.push(item),
			},
		} as never);
		expect(panels).toEqual([{ scope: "admin" }]);
		expect(slots).toEqual(["type.form.section"]);
		expect(routes).toEqual([]);
		expect(navItems).toEqual([]);
	});
});
