import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { registeredUpgradeHandler } from "../server/upgrade.ts";
import { handleError as typedErrors } from "#lib/server/errors.ts";
import { handle, handleError, init } from "./hooks.server.ts";

const config = { marker: "config" };
const startup = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/startup.ts", () => ({ startup }));
const startDatabase = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/db/index.ts", () => ({ startDatabase }));
const startAuth = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/auth/index.ts", () => ({ startAuth }));
const startPermissions = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/permissions/index.ts", () => ({ startPermissions }));
const handleAuth = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/auth/handle.ts", () => ({ handleAuth }));
const provideRequestContext = vi.hoisted(() => vi.fn());
const handleLocale = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/i18n.ts", () => ({ provideRequestContext, handleLocale }));
vi.mock("@sveltejs/kit/hooks", () => ({
	sequence: (...handlers: unknown[]) => handlers,
}));

describe("init", () => {
	it("validates the configuration, migrates and opens the database, starts authentication and the permissions, then registers the upgrade handler, which declines until collaboration exists", async () => {
		startup.mockReturnValue(config);
		await init();
		expect(startup).toHaveBeenCalledOnce();
		expect(startDatabase).toHaveBeenCalledWith(config);
		expect(startAuth).toHaveBeenCalledWith(config);
		expect(startDatabase.mock.invocationCallOrder[0]).toBeLessThan(
			startAuth.mock.invocationCallOrder[0]!,
		);
		expect(startPermissions).toHaveBeenCalledWith(config);
		expect(startDatabase.mock.invocationCallOrder[0]).toBeLessThan(
			startPermissions.mock.invocationCallOrder[0]!,
		);
		expect(provideRequestContext).toHaveBeenCalledOnce();
		const upgrade = registeredUpgradeHandler();
		expect(upgrade).toBeTypeOf("function");
		expect(upgrade!({} as IncomingMessage, {} as Duplex, Buffer.alloc(0))).toBe(
			false,
		);
	});
});

describe("handle", () => {
	it("loads the session before the locale strategy reads the user's language", () => {
		expect(handle).toEqual([handleAuth, handleLocale]);
	});
});

describe("handleError", () => {
	it("is the typed-error hook", () => {
		expect(handleError).toBe(typedErrors);
	});
});
