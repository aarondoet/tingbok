import { describe, expect, it, vi } from "vitest";

const reloadServerEntry = vi.hoisted(() =>
	vi.fn(async (entry: { id: string }) =>
		entry.id === "fixture:broken" ? "boom" : undefined,
	),
);
vi.mock("./live.ts", () => ({ reloadServerEntry }));

const { DEV_RELOAD_KEY, installDevReload } = await import("./dev.ts");

describe("the development reload hook", () => {
	it("publishes a reload of one plugin's server entry, returning the reason of a failure", async () => {
		installDevReload();
		const hook = (
			globalThis as Record<
				symbol,
				{ reloadServer(e: unknown): Promise<string | undefined> }
			>
		)[DEV_RELOAD_KEY]!;
		const entry = { id: "fixture:ok" };
		await expect(hook.reloadServer(entry)).resolves.toBeUndefined();
		expect(reloadServerEntry).toHaveBeenCalledWith(entry);
		await expect(hook.reloadServer({ id: "fixture:broken" })).resolves.toBe(
			"boom",
		);
	});

	it("uses the registry key shared with the Vite plugin", () => {
		expect(DEV_RELOAD_KEY).toBe(Symbol.for("tingbok.dev.reload"));
	});
});
