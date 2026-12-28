import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_people_", Object.keys(en)),
);

// The components have their own component tests in the browser; the entry only registers them.
for (const component of [
	"GroupPicker",
	"GroupSettingWidget",
	"GroupsPage",
	"PeoplePage",
	"PersonChip",
	"PersonPicker",
	"SearchHandleField",
]) {
	vi.doMock(`./${component}.svelte`, () => ({ default: {} }));
}

describe("the client entry", () => {
	it("adds the two admin pages, their navigation and the picker of the search filter, and exports the pickers", async () => {
		const routes: string[] = [];
		const items: string[] = [];
		const widgets: string[] = [];
		const overrides: string[] = [];
		const entry = (await import("./client.ts")).default;
		const exported = await entry.setup({
			ui: {
				route: (path: string) => routes.push(path),
				navItem: (item: { href: string }) => items.push(item.href),
				settingWidget: (name: string) => widgets.push(name),
				override: (key: string) => overrides.push(key),
			},
		} as never);
		expect(routes).toEqual(["/", "/groups"]);
		expect(widgets).toEqual(["people-group"]);
		expect(overrides).toEqual(["builtin:search/HandleField"]);
		expect(items).toEqual(["/x/builtin/people", "/x/builtin/people/groups"]);
		expect(Object.keys(exported as object).sort()).toEqual([
			"GroupPicker",
			"PersonChip",
			"PersonPicker",
		]);
	});
});
