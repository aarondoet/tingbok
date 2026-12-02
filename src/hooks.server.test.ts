import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { registeredUpgradeHandler } from "../server/upgrade.ts";
import { handle, init } from "./hooks.server.ts";

const config = { marker: "config" };
const startup = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/startup.ts", () => ({ startup }));
const startDatabase = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/db/index.ts", () => ({ startDatabase }));
const provideRequestContext = vi.hoisted(() => vi.fn());
const handleLocale = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/i18n.ts", () => ({ provideRequestContext, handleLocale }));
vi.mock("@sveltejs/kit/hooks", () => ({
	sequence: (...handlers: unknown[]) => handlers,
}));

describe("init", () => {
	it("validates the configuration, migrates and opens the database, then registers the upgrade handler, which declines until collaboration exists", async () => {
		startup.mockReturnValue(config);
		await init();
		expect(startup).toHaveBeenCalledOnce();
		expect(startDatabase).toHaveBeenCalledWith(config);
		expect(provideRequestContext).toHaveBeenCalledOnce();
		const upgrade = registeredUpgradeHandler();
		expect(upgrade).toBeTypeOf("function");
		expect(upgrade!({} as IncomingMessage, {} as Duplex, Buffer.alloc(0))).toBe(
			false,
		);
	});
});

describe("handle", () => {
	it("is the locale strategy (later preceded by authentication)", () => {
		expect(handle).toEqual([handleLocale]);
	});
});
