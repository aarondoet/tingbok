import { describe, expect, it, vi } from "vitest";
import { drain, type DrainStep } from "./shutdown.ts";

const log = { info: vi.fn(), error: vi.fn() };

describe("drain", () => {
	it("runs every step in order and logs each", async () => {
		const order: string[] = [];
		const steps: DrainStep[] = [
			{ name: "the job queue", run: async () => void order.push("jobs") },
			{ name: "the database pool", run: async () => void order.push("db") },
		];
		await drain(steps, log);
		expect(order).toEqual(["jobs", "db"]);
		expect(log.info).toHaveBeenCalledWith("Drained the job queue");
		expect(log.info).toHaveBeenCalledWith("Drained the database pool");
	});

	it("still closes the later steps when one fails, and then fails", async () => {
		const failure = new Error("a job did not stop");
		const closed = vi.fn();
		const steps: DrainStep[] = [
			{
				name: "the job queue",
				run: async () => {
					throw failure;
				},
			},
			{ name: "the database pool", run: async () => closed() },
		];
		await expect(drain(steps, log)).rejects.toThrow(
			"The instance did not drain cleanly",
		);
		expect(closed).toHaveBeenCalledOnce();
		expect(log.error).toHaveBeenCalledWith(
			{ err: failure },
			"Could not drain the job queue",
		);
	});

	it("drains the app's steps when none are given", async () => {
		// The app's steps stop the queue and the bus and close the pool; without them they succeed.
		await expect(drain(undefined, log)).resolves.toBeUndefined();
		expect(log.info).toHaveBeenCalledWith("Drained the bus");
	});
});
