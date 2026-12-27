/**
 * Drains an instance on SIGTERM (server/index.ts stops listening first). The steps run in order and
 * each one runs even when an earlier one failed, so the database pool is closed either way.
 */
import { stopBus } from "./bus/index.ts";
import { stopCollab } from "./collab/index.ts";
import { stopDatabase } from "./db/index.ts";
import { stopJobs } from "./jobs/index.ts";
import { stopLive } from "./live/index.ts";
import { stopPdf } from "./pdf/index.ts";
import { type Logger, logger } from "./log.ts";

export type DrainStep = { name: string; run: () => Promise<void> };

export const DRAIN_STEPS: readonly DrainStep[] = [
	{ name: "the collaboration connections", run: stopCollab },
	{ name: "the live connections", run: stopLive },
	{ name: "the job queue", run: stopJobs },
	{ name: "the PDF browser", run: stopPdf },
	{ name: "the bus", run: stopBus },
	{ name: "the database pool", run: stopDatabase },
];

/** Runs the steps in order; resolves when all have finished, and fails only if one did. */
export async function drain(
	steps: readonly DrainStep[] = DRAIN_STEPS,
	log: Pick<Logger, "info" | "error"> = logger,
): Promise<void> {
	let failed = false;
	for (const step of steps) {
		try {
			await step.run();
			log.info(`Drained ${step.name}`);
		} catch (error) {
			failed = true;
			log.error({ err: error }, `Could not drain ${step.name}`);
		}
	}
	if (failed) throw new Error("The instance did not drain cleanly");
}
