import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { debounce, PREVIEW_DELAY_MS } from "./debounce.ts";

describe("debounce", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("uses the preview's 150 ms delay", () => {
		expect(PREVIEW_DELAY_MS).toBe(150);
	});

	it("runs once, after the last call of a burst", () => {
		const callback = vi.fn();
		const debounced = debounce(callback, PREVIEW_DELAY_MS);
		debounced.call();
		vi.advanceTimersByTime(100);
		debounced.call();
		vi.advanceTimersByTime(100);
		expect(callback).not.toHaveBeenCalled();
		vi.advanceTimersByTime(50);
		expect(callback).toHaveBeenCalledTimes(1);
		vi.advanceTimersByTime(1000);
		expect(callback).toHaveBeenCalledTimes(1);
	});

	it("runs again for a later call", () => {
		const callback = vi.fn();
		const debounced = debounce(callback, PREVIEW_DELAY_MS);
		debounced.call();
		vi.advanceTimersByTime(PREVIEW_DELAY_MS);
		debounced.call();
		vi.advanceTimersByTime(PREVIEW_DELAY_MS);
		expect(callback).toHaveBeenCalledTimes(2);
	});

	it("drops a pending call when cancelled, and cancelling twice is harmless", () => {
		const callback = vi.fn();
		const debounced = debounce(callback, PREVIEW_DELAY_MS);
		debounced.cancel();
		debounced.call();
		debounced.cancel();
		debounced.cancel();
		vi.advanceTimersByTime(1000);
		expect(callback).not.toHaveBeenCalled();
	});

	it("can be injected with its own timers", () => {
		const timers = {
			set: vi.fn((callback: () => void) => {
				callback();
				return 7;
			}),
			clear: vi.fn(),
		};
		const callback = vi.fn();
		const debounced = debounce(callback, 10, timers);
		debounced.call();
		expect(callback).toHaveBeenCalledTimes(1);
		debounced.call();
		expect(timers.clear).toHaveBeenCalledWith(7);
	});
});
