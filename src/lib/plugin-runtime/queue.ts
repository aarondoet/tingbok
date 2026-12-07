import {
	type EnqueueOptions,
	type JobName,
	jobs,
} from "../server/jobs/index.ts";

/** Enqueues a plugin job on the instance's queue. */
export function enqueuePluginJob(
	name: JobName,
	data: object,
	options?: EnqueueOptions,
): Promise<string | null> {
	return jobs().enqueue(name, data, options);
}
