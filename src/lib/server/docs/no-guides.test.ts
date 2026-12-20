import { expect, it, vi } from "vitest";

vi.mock("virtual:plugins/docs", () => ({ docs: [] }));
vi.mock("#lib/plugin-runtime/instance.ts", () => ({
	activePluginIds: () => ["builtin:motions"],
	registrations: { identityAssignOf: () => undefined },
}));

const { docsLibrary } = await import("./index.ts");

it("names the plugin of a block type without a link when the plugin has no guide", () => {
	const library = docsLibrary();
	expect(library.groups("en").map(({ id }) => id)).not.toContain("plugins");
	const nodes = JSON.stringify(library.page("/docs/cheat-sheet", "en")!.nodes);
	expect(nodes).toContain("Motions");
	expect(nodes).not.toContain("/docs/plugins/");
});
