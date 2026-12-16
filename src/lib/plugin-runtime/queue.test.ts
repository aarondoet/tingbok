import { describe, expect, it, vi } from "vitest";

const enqueue = vi.hoisted(() => vi.fn(async () => "job-1"));
const cancelQueued = vi.hoisted(() => vi.fn(async () => 2));
vi.mock("../server/jobs/index.ts", () => ({
	jobs: () => ({ enqueue, cancelQueued }),
}));

const { cancelPluginJob, enqueuePluginJob, lateBoundJobs } =
	await import("./queue.ts");
const { PLUGIN_JOB_RETRY } = await import("@tingbok/plugin-sdk/runtime/server");

/** A job definition as the registrations make it: the name and a handler, with the plugin retry policy. */
const job = (name: string, handler: () => Promise<string>) =>
	({ name, retry: PLUGIN_JOB_RETRY, handler }) as never;

describe("cancelling a plugin job", () => {
	it("cancels the queued jobs under the key on the instance's queue, and gives the count", async () => {
		await expect(cancelPluginJob("builtin:todos/rebuild", "k")).resolves.toBe(
			2,
		);
		expect(cancelQueued).toHaveBeenCalledWith("builtin:todos/rebuild", "k");
	});
});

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

describe("the plugin jobs handed to the queue at startup", () => {
	it("runs the definition that is current when the job runs, so a reload replaces it", async () => {
		let definitions = [job("fixture:jobs/tick", async () => "old")];
		const handed = lateBoundJobs(() => definitions);
		expect(handed).toHaveLength(1);
		expect(handed[0]!.name).toBe("fixture:jobs/tick");
		definitions = [job("fixture:jobs/tick", async () => "new")];
		const run = { attempt: 1 } as never;
		await expect(handed[0]!.handler({} as never, run)).resolves.toBe("new");
	});

	it("fails with the job's name once its definition is gone", async () => {
		let definitions = [job("fixture:jobs/gone", async () => "x")];
		const handed = lateBoundJobs(() => definitions);
		definitions = [];
		await expect(handed[0]!.handler({} as never, {} as never)).rejects.toThrow(
			"The job fixture:jobs/gone is not defined",
		);
	});
});
