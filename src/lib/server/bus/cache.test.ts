import { describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { CACHE_TTL, createBusCache } from "./cache.ts";
import type { Bus, BusMessage } from "./types.ts";

/** A bus that only lets a test send messages and resyncs to the cache. */
function fakeBus() {
	const subscribers = new Set<(message: BusMessage) => void>();
	const resyncs = new Set<() => void>();
	const bus = {
		subscribe: vi.fn((channel: string, handler: (m: BusMessage) => void) => {
			expect(channel).toBe("cache");
			subscribers.add(handler);
			return () => void subscribers.delete(handler);
		}),
		onResync: vi.fn((handler: () => void) => {
			resyncs.add(handler);
			return () => void resyncs.delete(handler);
		}),
	} as unknown as Bus;
	return {
		bus,
		message: (payload: string) =>
			subscribers.forEach((handler) =>
				handler({ channel: "cache", payload, origin: "x", own: false }),
			),
		resync: () => resyncs.forEach((handler) => handler()),
		listeners: () => subscribers.size + resyncs.size,
	};
}

function setup() {
	const clock = new FakeClock();
	const fake = fakeBus();
	const cache = createBusCache(fake.bus, clock.now);
	let version = 0;
	const loader = vi.fn(async () => ++version);
	return { clock, fake, cache, loader };
}

describe("the bus cache", () => {
	it("loads once while the entry is fresh and loads again after the time to live", async () => {
		const { clock, cache, loader } = setup();
		const options = { invalidatedBy: "settings" };
		expect(await cache.cached("k", loader, options)).toBe(1);
		expect(await cache.cached("k", loader, options)).toBe(1);
		clock.advance({ seconds: CACHE_TTL.seconds - 1 });
		expect(await cache.cached("k", loader, options)).toBe(1);
		clock.advance({ seconds: 1 });
		expect(await cache.cached("k", loader, options)).toBe(2);
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it("uses the entry's own time to live when given", async () => {
		const { clock, cache, loader } = setup();
		const options = { invalidatedBy: "s", ttl: { minutes: 10 } };
		await cache.cached("k", loader, options);
		clock.advance({ minutes: 9 });
		expect(await cache.cached("k", loader, options)).toBe(1);
		clock.advance({ minutes: 1 });
		expect(await cache.cached("k", loader, options)).toBe(2);
	});

	it("shares one load between concurrent callers", async () => {
		const { cache, loader } = setup();
		const options = { invalidatedBy: "s" };
		const [a, b] = await Promise.all([
			cache.cached("k", loader, options),
			cache.cached("k", loader, options),
		]);
		expect([a, b]).toEqual([1, 1]);
		expect(loader).toHaveBeenCalledOnce();
	});

	it("keeps different keys apart", async () => {
		const { cache, loader } = setup();
		await cache.cached("a", loader, { invalidatedBy: "s" });
		await cache.cached("b", loader, { invalidatedBy: "s" });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it("drops the entries whose topic a message names, and only those", async () => {
		const { fake, cache, loader } = setup();
		await cache.cached("a", loader, { invalidatedBy: "settings" });
		await cache.cached("b", loader, { invalidatedBy: ["types", "settings"] });
		await cache.cached("c", loader, { invalidatedBy: "types" });
		expect(loader).toHaveBeenCalledTimes(3);

		fake.message("settings");
		await cache.cached("c", loader, { invalidatedBy: "types" });
		expect(loader).toHaveBeenCalledTimes(3);
		await cache.cached("a", loader, { invalidatedBy: "settings" });
		await cache.cached("b", loader, { invalidatedBy: ["types", "settings"] });
		expect(loader).toHaveBeenCalledTimes(5);

		fake.message("unrelated");
		await cache.cached("a", loader, { invalidatedBy: "settings" });
		expect(loader).toHaveBeenCalledTimes(5);
	});

	it("does not keep a load that an invalidation overtook", async () => {
		const { fake, cache } = setup();
		let release!: (value: string) => void;
		const slow = vi.fn(
			() => new Promise<string>((resolve) => (release = resolve)),
		);
		const pending = cache.cached("k", slow, { invalidatedBy: "s" });
		fake.message("s");
		release("stale");
		expect(await pending).toBe("stale");
		expect(
			await cache.cached("k", async () => "fresh", { invalidatedBy: "s" }),
		).toBe("fresh");
	});

	it("drops everything on a resync", async () => {
		const { fake, cache, loader } = setup();
		await cache.cached("a", loader, { invalidatedBy: "x" });
		await cache.cached("b", loader, { invalidatedBy: "y" });
		fake.resync();
		await cache.cached("a", loader, { invalidatedBy: "x" });
		await cache.cached("b", loader, { invalidatedBy: "y" });
		expect(loader).toHaveBeenCalledTimes(4);
	});

	it("does not cache a failed load, and a newer entry survives an older failure", async () => {
		const { cache } = setup();
		const options = { invalidatedBy: "s" };
		const failing = vi.fn(async () => {
			throw new Error("database down");
		});
		await expect(cache.cached("k", failing, options)).rejects.toThrow(
			"database down",
		);
		expect(await cache.cached("k", async () => "ok", options)).toBe("ok");
		expect(failing).toHaveBeenCalledOnce();

		// An entry replaced after its TTL is not dropped by the old entry's late failure.
		const { clock, cache: other } = setup();
		let fail!: (error: Error) => void;
		const slowFailing = () =>
			new Promise<string>((_, reject) => (fail = reject));
		const first = other.cached("k", slowFailing, { invalidatedBy: "s" });
		clock.advance({ minutes: 5 });
		expect(
			await other.cached("k", async () => "newer", { invalidatedBy: "s" }),
		).toBe("newer");
		fail(new Error("late failure"));
		await expect(first).rejects.toThrow("late failure");
		expect(
			await other.cached("k", async () => "again", { invalidatedBy: "s" }),
		).toBe("newer");
	});

	it("stops listening and forgets everything when closed", async () => {
		const { fake, cache, loader } = setup();
		expect(fake.listeners()).toBe(2);
		await cache.cached("k", loader, { invalidatedBy: "s" });
		cache.close();
		expect(fake.listeners()).toBe(0);
		await cache.cached("k", loader, { invalidatedBy: "s" });
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it("uses the system clock by default", async () => {
		const fake = fakeBus();
		const cache = createBusCache(fake.bus);
		const loader = vi.fn(async () => 1);
		await cache.cached("k", loader, { invalidatedBy: "s" });
		await cache.cached("k", loader, { invalidatedBy: "s" });
		expect(loader).toHaveBeenCalledOnce();
	});
});
