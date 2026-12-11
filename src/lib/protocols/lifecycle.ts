/*
 * The lifecycle of a protocol (P6-10): which status may follow which, and which header action performs
 * a transition. Pure, so the server's transition function and the page share one table. Publishing
 * (`draft → publishing → published`) and unpublishing (`published → draft`) are listed because the
 * transition function rejects everything else; their actions arrive with publishing.
 */
import type { ProtocolStatus } from "@tingbok/plugin-sdk";

export type { ProtocolStatus };

/** The statuses a protocol may move to from each status. */
export const TRANSITIONS: Record<ProtocolStatus, readonly ProtocolStatus[]> = {
	planned: ["in-progress"],
	"in-progress": ["draft"],
	draft: ["in-progress", "publishing"],
	publishing: ["published", "draft"],
	published: ["draft"],
};

/** Whether a protocol in `from` may move to `to`. */
export function canTransition(from: string, to: string): boolean {
	return (TRANSITIONS[from as ProtocolStatus] ?? []).includes(
		to as ProtocolStatus,
	);
}

/** The header actions of the page. */
export type LifecycleAction = "start" | "compile" | "reopen";

/**
 * The actions a status offers: "Start meeting" while planned, "Compile draft" while in progress and
 * in draft (for a new release candidate after fixes), "Reopen for editing" in draft.
 */
export function actionsFor(status: string): LifecycleAction[] {
	switch (status) {
		case "planned":
			return ["start"];
		case "in-progress":
			return ["compile"];
		case "draft":
			return ["compile", "reopen"];
		default:
			return [];
	}
}

/**
 * Whether the text has changed since the last compile: never compiled, or updates newer than the
 * last one the compile covered. `newestUpdateId` is the newest update id of the text (0 for none).
 */
export function changedSinceCompile(
	compiledUpToId: number | null,
	newestUpdateId: number,
): boolean {
	return compiledUpToId === null || compiledUpToId < newestUpdateId;
}
