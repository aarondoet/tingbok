import { describe, expect, it, vi } from "vitest";
import type { PluginDb, PluginId } from "@tingbok/plugin-sdk";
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
		const load = async () => 5;
		expect(await cache.cached("site", load, { invalidatedBy: "all" })).toBe(5);
		expect(cached).toHaveBeenCalledWith("plugin:tingbok:feeds:site", load, {
			invalidatedBy: ["plugin:tingbok:feeds:all"],
		});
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
