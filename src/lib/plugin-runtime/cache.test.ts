import { describe, expect, it, vi } from "vitest";
import type { PluginDb, PluginId } from "@tingbok/plugin-sdk";
import { acting } from "./acting.ts";
import { pluginCache } from "./cache.ts";

const id = "tingbok:feeds" as PluginId;
const tx = {} as PluginDb;

function fakes() {
	const cached = vi.fn(async (_key: string, loader: () => Promise<unknown>) =>
		loader(),
	);
	const publish = vi.fn(async () => {});
	return { cached, publish, deps: { cached, publish } as never };
}

describe("the plugin cache", () => {
	it("keeps values under keys and topics the plugin's id prefixes", async () => {
		const { cached, deps } = fakes();
		const cache = pluginCache(id, deps);
		const load = vi.fn(async () => 5);
		expect(await cache.cached("site", load, { invalidatedBy: "all" })).toBe(5);
		expect(cached).toHaveBeenCalledWith(
			"plugin:tingbok:feeds:site",
			expect.any(Function),
			{ invalidatedBy: ["plugin:tingbok:feeds:all"] },
		);
		expect(load).toHaveBeenCalledOnce();
	});

	it("loads a value with the rights of a visitor, whoever asks first", async () => {
		const { deps } = fakes();
		const ada = { kind: "user", id: "ada", groups: new Set<string>() } as const;
		const value = await acting.run(ada, () =>
			pluginCache(id, deps).cached("who", async () => acting.current(), {
				invalidatedBy: "all",
			}),
		);
		expect(value).toEqual({ kind: "anonymous" });
	});

	it("passes several topics and the time to live on", async () => {
		const { cached, deps } = fakes();
		await pluginCache(id, deps).cached("site", async () => 5, {
			invalidatedBy: ["a", "b"],
			ttl: { minutes: 5 },
		});
		expect(cached).toHaveBeenCalledWith(
			"plugin:tingbok:feeds:site",
			expect.any(Function),
			{
				invalidatedBy: ["plugin:tingbok:feeds:a", "plugin:tingbok:feeds:b"],
				ttl: { minutes: 5 },
			},
		);
	});

	it("invalidates only its own topics, in the plugin's transaction", async () => {
		const { publish, deps } = fakes();
		await pluginCache(id, deps).invalidate(tx, "all");
		expect(publish).toHaveBeenCalledWith(tx, "plugin:tingbok:feeds:all");
	});
});
