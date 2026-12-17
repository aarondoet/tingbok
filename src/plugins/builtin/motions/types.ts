/*
 * The public types of `builtin:motions`: the events other plugins observe
 * (`ctx.hooks.after("builtin:motions/motion.decided", …)`), delivered at least once.
 */
import type { MotionStatus } from "./block.ts";

declare module "@tingbok/plugin-sdk" {
	interface PluginEvents {
		"builtin:motions/motion.decided": {
			motionId: string;
			status: MotionStatus;
		};
		"builtin:motions/motion.deleted": { motionId: string };
		"builtin:motions/motion.changed": { motionIds: string[] };
	}
}
