import { isHttpError } from "@sveltejs/kit";
import { afterEach, describe, expect, it, vi } from "vitest";

const load = async () => {
	vi.resetModules();
	const { load } = await import("./+page.ts");
	return (load as () => unknown)();
};

afterEach(() => vi.unstubAllGlobals());

describe("the gallery's load", () => {
	it("lists every example of the core and shell components", async () => {
		const data = (await load()) as {
			core: { name: string }[];
			shell: { name: string }[];
		};
		expect(data.core.map((e) => e.name)).toContain("Button");
		expect(data.core.map((e) => e.name)).toContain("RecurrenceBuilder");
		expect(data.core.map((e) => e.name)).toContain("TimePicker");
		expect(data.shell.map((e) => e.name)).toEqual([
			"LanguagePicker",
			"Navbar",
			"Sidebar",
			"ThemeToggle",
		]);
		// The first import transforms every example; under a full run that takes longer than the default.
	}, 120_000);

	it("answers 404 in builds without test routes", async () => {
		vi.stubGlobal("__TEST_ROUTES__", false);
		let thrown: unknown;
		try {
			await load();
		} catch (e) {
			thrown = e;
		}
		expect(isHttpError(thrown, 404)).toBe(true);
	});
});
