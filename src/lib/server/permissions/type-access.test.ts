import { describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { snapshot, typeAccess } from "../../../../tests/helpers/permissions.ts";
import { createTypeAccessCache, TYPE_ACCESS_TTL } from "./type-access.ts";
import type { TypeAccessSnapshot } from "./types.ts";

function deferred() {
	let resolve!: (value: TypeAccessSnapshot) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<TypeAccessSnapshot>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const first = snapshot({ t: typeAccess({ public: ["a"] }) });
const second = snapshot({ t: typeAccess({ public: ["b"] }) });

describe("the type access cache", () => {
	it("keeps a snapshot for its time to live (30 seconds by default), then loads again", async () => {
		const clock = new FakeClock();
		const load = vi
			.fn<() => Promise<TypeAccessSnapshot>>()
			.mockResolvedValueOnce(first)
			.mockResolvedValueOnce(second);
		const cache = createTypeAccessCache({ load, clock: clock.now });
		expect(TYPE_ACCESS_TTL).toEqual({ seconds: 30 });
		expect(await cache.get()).toBe(first);
		clock.advance({ seconds: 29 });
		expect(await cache.get()).toBe(first);
		expect(load).toHaveBeenCalledOnce();
		clock.advance({ seconds: 1 });
		expect(await cache.get()).toBe(second);
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("loads once for concurrent requests", async () => {
		const pending = deferred();
		const load = vi.fn(() => pending.promise);
		const cache = createTypeAccessCache({
			load,
			clock: new FakeClock().now,
			ttl: { minutes: 1 },
		});
		const both = Promise.all([cache.get(), cache.get()]);
		pending.resolve(first);
		expect(await both).toEqual([first, first]);
		expect(load).toHaveBeenCalledOnce();
	});

	it("loads anew after invalidate(), and never caches a load that started before it", async () => {
		const stale = deferred();
		const load = vi
			.fn<() => Promise<TypeAccessSnapshot>>()
			.mockReturnValueOnce(stale.promise)
			.mockResolvedValueOnce(second)
			.mockResolvedValueOnce(first);
		const cache = createTypeAccessCache({ load, clock: new FakeClock().now });
		const early = cache.get();
		cache.invalidate();
		const fresh = await cache.get();
		stale.resolve(first);
		// The request that started the stale load still gets its result.
		expect(await early).toBe(first);
		expect(fresh).toBe(second);
		expect(await cache.get()).toBe(second);
		cache.invalidate();
		expect(await cache.get()).toBe(first);
		expect(load).toHaveBeenCalledTimes(3);
	});

	it("retries after a failed load, and ignores the failure of a load invalidated meanwhile", async () => {
		const failing = deferred();
		const load = vi
			.fn<() => Promise<TypeAccessSnapshot>>()
			.mockRejectedValueOnce(new Error("database down"))
			.mockReturnValueOnce(failing.promise)
			.mockResolvedValueOnce(first);
		const cache = createTypeAccessCache({ load, clock: new FakeClock().now });
		await expect(cache.get()).rejects.toThrow("database down");
		const invalidated = cache.get();
		cache.invalidate();
		failing.reject(new Error("late"));
		await expect(invalidated).rejects.toThrow("late");
		expect(await cache.get()).toBe(first);
		expect(load).toHaveBeenCalledTimes(3);
	});
});
