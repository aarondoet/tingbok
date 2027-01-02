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
	import.meta.glob<{ default: { kind: string } }>("../../plugins/*/client.ts"),
);

it("covers the official plugins", () => {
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
