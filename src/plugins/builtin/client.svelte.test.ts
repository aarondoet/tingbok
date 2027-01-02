import { expect, it, vi } from "vitest";

type Load = () => Promise<{ default: unknown }>;

/** What the client entry under test wrapped in `lazy`. */
const loads = vi.hoisted((): Load[] => []);
vi.mock("@tingbok/plugin-sdk/client", async (original) => ({
	...(await original<object>()),
	lazy: (load: Load) => {
		loads.push(load);
		return () => undefined;
	},
}));

const entries = Object.entries(
	import.meta.glob<{ default: { kind: string } }>("./*/client.ts"),
);

it("covers the built-in plugins", () => {
	expect(entries.length).toBeGreaterThan(5);
});

it.each(entries)(
	"%s loads each component that it registers",
	async (_path, entry) => {
		loads.length = 0;
		expect((await entry()).default.kind).toBe("client");
		expect(loads.length).toBeGreaterThan(0);
		for (const load of loads) {
			expect((await load()).default).toBeTypeOf("function");
		}
	},
);

// Last: it imports all entries at once, and a module runs only the first time.
it("registers what every built-in plugin adds, without a failure", async () => {
	const { summaries } = await import("virtual:plugins/summaries");
	const { runtimeFor } = await import("#lib/plugin-runtime/client/load.ts");
	const builtins = summaries
		.map(({ id }) => id)
		.filter((id) => id.startsWith("builtin:"));
	expect(builtins.length).toBe(entries.length);
	expect(runtimeFor(builtins).failures).toEqual([]);
});
