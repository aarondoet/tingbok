import { describe, expect, it, vi } from "vitest";

const enqueue = vi.hoisted(() => vi.fn(async () => "job-1"));
vi.mock("../server/jobs/index.ts", () => ({ jobs: () => ({ enqueue }) }));

const { enqueuePluginJob } = await import("./queue.ts");

describe("enqueuing a plugin job", () => {
	it("enqueues on the instance's queue with the same name, data and options", async () => {
		const options = { singletonKey: "k" };
		await expect(
			enqueuePluginJob("builtin:todos/rebuild", { n: 1 }, options),
		).resolves.toBe("job-1");
		expect(enqueue).toHaveBeenCalledWith(
			"builtin:todos/rebuild",
			{ n: 1 },
			options,
		);
	});
});
