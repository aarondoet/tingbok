import { afterEach, describe, expect, it, vi } from "vitest";
import { withTimeout } from "./with-timeout.ts";

afterEach(() => vi.useRealTimers());

describe("withTimeout", () => {
	it("hands on what the run answers in time, a failure as well", async () => {
		await expect(withTimeout(Promise.resolve("ok"), 50)).resolves.toBe("ok");
		await expect(
			withTimeout(Promise.reject(new Error("no")), 50),
		).rejects.toThrow("no");
	});

	it("stops waiting after the time", async () => {
		vi.useFakeTimers();
		const waiting = expect(
			withTimeout(new Promise(() => undefined), 50),
		).rejects.toThrow("no answer within 50 ms");
		await vi.advanceTimersByTimeAsync(50);
		await waiting;
	});
});
