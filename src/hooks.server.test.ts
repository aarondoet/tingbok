import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { registeredUpgradeHandler } from "../server/upgrade.ts";
import { init } from "./hooks.server.ts";

const startup = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/startup.ts", () => ({ startup }));

describe("init", () => {
	it("validates the configuration, then registers the upgrade handler, which declines until collaboration exists", async () => {
		await init();
		expect(startup).toHaveBeenCalledOnce();
		const upgrade = registeredUpgradeHandler();
		expect(upgrade).toBeTypeOf("function");
		expect(upgrade!({} as IncomingMessage, {} as Duplex, Buffer.alloc(0))).toBe(
			false,
		);
	});
});
