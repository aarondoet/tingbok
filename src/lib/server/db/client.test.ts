import { describe, expect, it, vi } from "vitest";
import { isDeadlock, retryDeadlocks } from "./client.ts";

const deadlock = () =>
	Object.assign(new Error("deadlock detected"), { code: "40P01" });

describe("isDeadlock", () => {
	it("recognises the deadlock code on the error itself", () => {
		expect(isDeadlock(deadlock())).toBe(true);
	});

	it("looks through the causes that Drizzle wraps around the driver's error", () => {
		const wrapped = Object.assign(new Error("Failed query"), {
			cause: deadlock(),
		});
		expect(isDeadlock(wrapped)).toBe(true);
	});

	it("gives up after a few causes", () => {
		let error: unknown = deadlock();
		for (let depth = 0; depth < 6; depth++) error = { cause: error };
		expect(isDeadlock(error)).toBe(false);
	});

	it("is false for other errors, other codes and values that are not errors", () => {
		expect(isDeadlock(new Error("boom"))).toBe(false);
		expect(isDeadlock({ code: "23505" })).toBe(false);
		expect(isDeadlock({ cause: "not an error" })).toBe(false);
		expect(isDeadlock(undefined)).toBe(false);
		expect(isDeadlock("40P01")).toBe(false);
	});
});

describe("retryDeadlocks", () => {
	it("returns the value of an attempt that succeeds", async () => {
		const attempt = vi.fn(async () => "done");
		await expect(retryDeadlocks(attempt)).resolves.toBe("done");
		expect(attempt).toHaveBeenCalledTimes(1);
	});

	it("runs a deadlocked attempt again and returns the one that succeeds", async () => {
		const attempt = vi
			.fn<() => Promise<string>>()
			.mockRejectedValueOnce(deadlock())
			.mockRejectedValueOnce(deadlock())
			.mockResolvedValueOnce("done");
		await expect(retryDeadlocks(attempt)).resolves.toBe("done");
		expect(attempt).toHaveBeenCalledTimes(3);
	});

	it("rethrows the deadlock once the attempts are used up", async () => {
		const attempt = vi.fn(async (): Promise<string> => {
			throw deadlock();
		});
		await expect(retryDeadlocks(attempt)).rejects.toThrow("deadlock detected");
		expect(attempt).toHaveBeenCalledTimes(5);
	});

	it("does not retry any other error", async () => {
		const attempt = vi.fn(async (): Promise<string> => {
			throw new Error("constraint violated");
		});
		await expect(retryDeadlocks(attempt)).rejects.toThrow(
			"constraint violated",
		);
		expect(attempt).toHaveBeenCalledTimes(1);
	});
});
