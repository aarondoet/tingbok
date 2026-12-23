/*
 * The public types of `builtin:motions`: the events other plugins observe
 * (`ctx.hooks.after("builtin:motions/motion.decided", …)`), delivered at least once, and the server exports
 * they read through `ctx.plugins.get("builtin:motions")`.
 */
import type { MotionStatus } from "./block.ts";

/** A motion's decision as its public occurrences add it up; internal occurrences never count. */
export type MotionDecision =
	| { status?: undefined }
	| {
			status: MotionStatus;
			/** The protocol of the occurrence that wrote the status. */
			protocolId: string;
			/** That protocol's date, `YYYY-MM-DD`. */
			date: string;
	  };

/** The server-side exports of `builtin:motions`. */
export interface MotionsExports {
	/** The decision of a motion (`M-<n>`) in published public text, or `undefined` when no motion has this ID. */
	decisionOf(motionId: string): Promise<MotionDecision | undefined>;
	/**
	 * The motions a meeting type raised on or after `from` (`YYYY-MM-DD`), oldest first, at most 200: their IDs
	 * and the dates of their first occurrences, no text. The caller decides who may see the list.
	 */
	motionsOfType(input: {
		typeId: string;
		from: string;
	}): Promise<{ motionId: string; createdOn: string }[]>;
}

declare module "@tingbok/plugin-sdk" {
	interface PluginExports {
		"builtin:motions": MotionsExports;
	}
	interface PluginEvents {
		"builtin:motions/motion.decided": {
			motionId: string;
			status: MotionStatus;
		};
		"builtin:motions/motion.deleted": { motionId: string };
		"builtin:motions/motion.changed": { motionIds: string[] };
	}
}
