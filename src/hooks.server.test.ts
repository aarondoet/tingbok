import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { describe, expect, it } from "vitest";
import { registeredUpgradeHandler } from "../server/upgrade.ts";
import { init } from "./hooks.server.ts";

describe("init", () => {
	it("registers the collaboration upgrade handler, which declines until it exists", async () => {
		await init();
		const upgrade = registeredUpgradeHandler();
		expect(upgrade).toBeTypeOf("function");
		expect(upgrade!({} as IncomingMessage, {} as Duplex, Buffer.alloc(0))).toBe(
			false,
		);
	});
});
