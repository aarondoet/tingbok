import { describe, expect, it } from "vitest";
import type { PluginId } from "./id.ts";
import { createProviders } from "./providers.ts";

describe("createProviders", () => {
	const running = new Set(["acme:post", "acme:fax"]);
	const providers = createProviders<{ id: string; send(): string }>({
		version: (id) => (running.has(id) ? "1.0.0" : undefined),
	});
	const by = (what: string) => ({ id: "send", send: () => what });

	it("keeps the providers of the enabled plugins, by key", () => {
		providers.register("acme:post" as PluginId, by("post"));
		providers.register("acme:fax" as PluginId, by("fax"));
		expect(providers.list().map(({ key }) => key)).toEqual([
			"acme:fax/send",
			"acme:post/send",
		]);
		expect(providers.get("acme:post/send")).toMatchObject({
			pluginId: "acme:post",
		});
		expect(providers.get("acme:post/send")!.provider.send()).toBe("post");

		running.delete("acme:post");
		expect(providers.get("acme:post/send")).toBeUndefined();
		expect(providers.list()).toHaveLength(1);
		expect(providers.get("acme:post/other")).toBeUndefined();
	});

	it("refuses an id that cannot be part of a key", () => {
		expect(() =>
			providers.register("acme:fax" as PluginId, {
				id: "Send It",
				send: () => "",
			}),
		).toThrow("lower-case words");
	});
});
