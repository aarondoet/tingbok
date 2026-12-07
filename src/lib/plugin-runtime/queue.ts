import {
	type EnqueueOptions,
	type JobDefinition,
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

/**
 * The plugin jobs for the queue at startup. Each handler looks its definition up when the job runs, so
 * a development reload that defines the job again (`registrations.forget`, then the setup) is the one
 * that runs. A job whose definition was dropped and not defined again fails with a clear message.
 */
export function lateBoundJobs(
	current: () => readonly JobDefinition[],
): JobDefinition[] {
	return current().map((definition) => ({
		...definition,
		handler: async (data, run) => {
			const live = current().find((job) => job.name === definition.name);
			if (!live) {
				throw new Error(`The job ${definition.name} is not defined`);
			}
			return live.handler(data, run);
		},
	}));
}
