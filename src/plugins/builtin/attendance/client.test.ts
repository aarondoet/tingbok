import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_attendance_", Object.keys(en)),
);

// The components have their own component tests in the browser; the entry only registers them.
for (const component of ["AttendancePanel", "StatisticsPage", "TypeSettings"]) {
	vi.doMock(`./${component}.svelte`, () => ({ default: {} }));
}

describe("the client entry", () => {
	it("adds the attendance panel to the protocol sidebar, its section to the type form and the statistics page to its routes", async () => {
		const slots: { name: string; order?: number }[] = [];
		const routes: { path: string; title: unknown }[] = [];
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
			},
		} as never);
		expect(slots).toEqual([
			{ name: "protocol.sidebar", order: 10 },
			{ name: "type.form.section", order: 10 },
		]);
		expect(routes.map((route) => route.path)).toEqual(["/statistics"]);
		expect(routes[0]!.title).toBeDefined();
	});
});
