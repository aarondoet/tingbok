import { describe, expect, it, vi } from "vitest";
import type { PluginId } from "@tingbok/plugin-sdk";
import { FakeClock } from "../../../tests/helpers/clock.ts";
import {
	type Activation,
	CORE_SOURCE,
	PluginActivation,
	type PluginRow,
	requestedPlugins,
	refreshInBackground,
	sourcePriority,
	unownedSourcesOf,
} from "./activation.ts";
import type { Resolution } from "@tingbok/plugin-sdk/runtime";

const row = (
	pluginId: string,
	enableSeq: number,
	enabled = true,
): PluginRow => ({
	pluginId: pluginId as PluginId,
	enabled,
	installedVersion: "1.0.0",
	enableSeq,
});

const emptyResolution: Resolution = {
	order: [],
	states: new Map(),
	permissions: {} as Resolution["permissions"],
};

describe("sourcePriority", () => {
	it("orders the running plugins by enable sequence, most recent first, then core", () => {
		const rows = [row("a:one", 1), row("a:two", 3), row("a:three", 2)];
		const sources = { "a:one": 1, "a:two": 2, "a:three": 3 } as Record<
			string,
			number
		>;
		const order = sourcePriority(
			rows,
			["a:one", "a:two", "a:three"] as PluginId[],
			(id) => sources[id],
		);
		expect(order).toEqual([2, 3, 1, CORE_SOURCE]);
	});

	it("leaves out plugins that do not run or have no source", () => {
		const rows = [row("a:one", 1), row("a:two", 2), row("a:three", 3)];
		const order = sourcePriority(
			rows,
			["a:one", "a:three"] as PluginId[],
			(id) => (id === "a:one" ? 1 : undefined),
		);
		expect(order).toEqual([1, CORE_SOURCE]);
	});

	it("keeps message sources no plugin owns after the plugins and before core", () => {
		const order = sourcePriority(
			[row("a:one", 1)],
			["a:one"] as PluginId[],
			() => 1,
			[9],
		);
		expect(order).toEqual([1, 9, CORE_SOURCE]);
	});

	it("is just core when nothing runs", () => {
		expect(sourcePriority([], [], () => 1)).toEqual([CORE_SOURCE]);
	});

	it("ranks a running plugin without an enablement row last among plugins", () => {
		const order = sourcePriority(
			[row("a:one", 5)],
			["a:one", "a:two"] as PluginId[],
			(id) => (id === "a:one" ? 1 : 2),
		);
		expect(order).toEqual([1, 2, CORE_SOURCE]);
	});

	it("breaks a tie by plugin id, so the order is total", () => {
		const rows = [row("a:b", 4), row("a:a", 4)];
		const order = sourcePriority(rows, ["a:b", "a:a"] as PluginId[], (id) =>
			id === "a:a" ? 10 : 20,
		);
		expect(order).toEqual([10, 20, CORE_SOURCE]);
	});

	it("orders tied plugins by id whichever order they are compared in", () => {
		const rows = [row("a:c", 4), row("a:a", 4), row("a:b", 4)];
		const order = sourcePriority(
			rows,
			["a:c", "a:a", "a:b"] as PluginId[],
			(id) => (id === "a:a" ? 1 : id === "a:b" ? 2 : 3),
		);
		expect(order).toEqual([1, 2, 3, CORE_SOURCE]);
	});
});

describe("requestedPlugins", () => {
	it("takes the enabled plugins only", () => {
		const set = requestedPlugins([row("a:one", 1), row("a:two", 2, false)]);
		expect([...set]).toEqual(["a:one"]);
	});
});

describe("PluginActivation", () => {
	function setup(initial: { epoch: number; rows: PluginRow[] }[]) {
		const clock = new FakeClock("2026-01-05T09:00:00Z");
		const reads = [...initial];
		const read = vi.fn(async () => {
			const next = reads.length > 1 ? reads.shift()! : reads[0]!;
			return next;
		});
		const apply = vi.fn<(activation: Activation) => void>();
		const registry = {
			apply: vi.fn(() => emptyResolution),
		};
		const activation = new PluginActivation({
			sourceOf: () => 1,
			unowned: [],
			read,
			registry,
			apply,
			clock: clock.now,
			ttl: { seconds: 30 },
		});
		return { activation, clock, read, apply, registry };
	}

	it("throws before the first refresh", () => {
		const { activation } = setup([{ epoch: 0, rows: [] }]);
		expect(() => activation.current).toThrow(/before its first refresh/);
	});

	it("applies the enablement it read, with the epoch and the sources", async () => {
		const { activation, apply, registry } = setup([
			{ epoch: 7, rows: [row("a:one", 1)] },
		]);
		const result = await activation.refresh();
		expect(result.epoch).toBe(7);
		expect(registry.apply).toHaveBeenCalledWith(new Set(["a:one"]));
		expect(apply).toHaveBeenCalledWith(result);
		expect(activation.current).toBe(result);
	});

	it("shares one read between concurrent refreshes, and reads once more for those during it", async () => {
		const { activation, read } = setup([{ epoch: 1, rows: [] }]);
		await Promise.all([
			activation.refresh(),
			activation.refresh(),
			activation.refresh(),
		]);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it("does not lose a change that arrives while a read is running", async () => {
		const { activation, read } = setup([
			{ epoch: 1, rows: [] },
			{ epoch: 2, rows: [row("a:one", 1)] },
		]);
		const first = activation.refresh();
		const second = activation.refresh();
		expect((await second).epoch).toBe(2);
		expect(await first).toBe(activation.current);
		expect(activation.current.epoch).toBe(2);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it("starts a new read after the running one ends, when nothing was requested during it", async () => {
		const { activation, read } = setup([{ epoch: 1, rows: [] }]);
		await activation.refresh();
		await activation.refresh();
		expect(read).toHaveBeenCalledTimes(2);
	});

	it("reads again once the time to live has passed, and not before", async () => {
		const { activation, clock, read } = setup([
			{ epoch: 1, rows: [] },
			{ epoch: 2, rows: [] },
		]);
		await activation.ensure();
		clock.advance({ seconds: 29 });
		expect((await activation.ensure()).epoch).toBe(1);
		expect(read).toHaveBeenCalledTimes(1);
		clock.advance({ seconds: 1 });
		expect((await activation.ensure()).epoch).toBe(2);
		expect(read).toHaveBeenCalledTimes(2);
	});

	it("reads on the first ensure", async () => {
		const { activation, read } = setup([{ epoch: 3, rows: [] }]);
		expect((await activation.ensure()).epoch).toBe(3);
		expect(read).toHaveBeenCalledTimes(1);
	});

	it("propagates a failed read and keeps the previous activation", async () => {
		const { activation, read } = setup([{ epoch: 1, rows: [] }]);
		await activation.refresh();
		read.mockRejectedValueOnce(new Error("database down"));
		await expect(activation.refresh()).rejects.toThrow("database down");
		expect(activation.current.epoch).toBe(1);
	});
});

describe("unownedSourcesOf", () => {
	it("keeps the defined sources no plugin owns, most recent first, without core", () => {
		expect(unownedSourcesOf([0, 1, 2, 3, 4], [2])).toEqual([4, 3, 1]);
		expect(unownedSourcesOf([0], [])).toEqual([]);
	});
});

describe("refreshInBackground", () => {
	it("refreshes and logs nothing when the read succeeds", async () => {
		const refresh = vi.fn(async () => undefined);
		const log = { error: vi.fn() };
		refreshInBackground({ refresh }, log);
		await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
		expect(log.error).not.toHaveBeenCalled();
	});

	it("logs a failed read instead of throwing it into the bus handler", async () => {
		const failure = new Error("database gone");
		const log = { error: vi.fn() };
		refreshInBackground({ refresh: () => Promise.reject(failure) }, log);
		await vi.waitFor(() => expect(log.error).toHaveBeenCalledOnce());
		expect(log.error).toHaveBeenCalledWith(
			{ err: failure },
			"The plugin enablement could not be read",
		);
	});
});
