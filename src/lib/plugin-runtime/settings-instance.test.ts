import * as v from "valibot";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	publish: vi.fn(async () => {}),
	cached: vi.fn(async (_key: string, loader: () => Promise<unknown>) =>
		loader(),
	),
	emit: vi.fn(async () => "event"),
	findFirst: vi.fn(async () => undefined),
	db: vi.fn(),
	config: vi.fn(),
}));

vi.mock("../server/bus/index.ts", () => ({
	bus: () => ({ publish: mocks.publish }),
	cached: mocks.cached,
}));
vi.mock("../server/db/index.ts", () => ({ db: mocks.db }));
vi.mock("../server/outbox/index.ts", () => ({ emit: mocks.emit }));
vi.mock("../server/startup.ts", () => ({ config: mocks.config }));

const { publishCache, settingsStore } = await import("./settings-instance.ts");

beforeEach(() => {
	mocks.db.mockReturnValue({
		query: { pluginSetting: { findFirst: mocks.findFirst } },
	});
	mocks.config.mockReturnValue({
		settingsEncryptionKey: { reveal: () => new Uint8Array(32).fill(3) },
	});
	mocks.cached.mockClear();
	mocks.findFirst.mockClear();
});

describe("settingsStore", () => {
	it("is created once, on first use, from the validated configuration", async () => {
		const store = settingsStore();
		expect(settingsStore()).toBe(store);
		expect(mocks.config).toHaveBeenCalled();
	});

	it("reads through the bus cache and the instance's pool", async () => {
		const settings = settingsStore().forPlugin("builtin:wired", {
			global: v.object({ label: v.optional(v.string(), "x") }),
		});
		expect(await settings.global.view()).toEqual({ values: {}, secrets: [] });
		expect(mocks.cached).toHaveBeenCalledWith(
			"settings:builtin:wired:global:",
			expect.any(Function),
			{ invalidatedBy: "settings:builtin:wired:global:" },
		);
		expect(mocks.db).toHaveBeenCalled();
		expect(mocks.findFirst).toHaveBeenCalled();
	});

	it("publishes the cache topic on the bus, inside the caller's transaction", async () => {
		const tx = { marker: "tx" } as never;
		await publishCache(tx, "settings:builtin:wired:global:");
		expect(mocks.publish).toHaveBeenCalledWith(
			tx,
			"cache",
			"settings:builtin:wired:global:",
		);
	});
});
