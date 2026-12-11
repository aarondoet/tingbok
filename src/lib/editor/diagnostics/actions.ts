/*
 * Running an action of a diagnostic for an editor: one structured edit with the user's origin, which
 * the session's undo manager tracks and keeps as a step of its own. The result is told to the user in
 * a message for the live region.
 */
import type * as Y from "@y/y";
import { m } from "#lib/i18n/generated/messages.js";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import {
	applyIgnore,
	type IgnoreAction,
	type IgnoreOutcome,
	type IgnoreTarget,
} from "./ignore.ts";

/** What the editor gives the actions. */
export interface ActionHost {
	readonly ytext: Y.Node;
	readonly registry: SyntaxRegistry;
	/** The origin of this user's structured edits; the undo manager tracks it. */
	readonly origin: object;
	readonly undoManager?: Y.UndoManager;
}

/** The message that tells what an action did. */
export function outcomeMessage(
	action: IgnoreAction,
	status: IgnoreOutcome["status"],
	message: string,
): string {
	switch (status) {
		case "applied":
			return action === "remove"
				? m.diagnostic_announce_removed({ message })
				: m.diagnostic_announce_ignored({ message });
		case "unchanged":
			return m.diagnostic_announce_unchanged({ message });
		case "reason-required":
			return m.diagnostic_announce_reason_required();
		case "reason-conflict":
			return m.diagnostic_announce_reason_conflict();
		case "unwritable-reason":
			return m.diagnostic_announce_unwritable_reason();
		case "failed":
			return m.diagnostic_announce_failed();
		default:
			return m.diagnostic_announce_unavailable();
	}
}

/** Applies an action as one undo step and returns what happened. */
export function runAction(
	host: ActionHost,
	target: IgnoreTarget,
	action: IgnoreAction,
	reason: string | undefined,
): IgnoreOutcome["status"] {
	host.undoManager?.addTrackedOrigin(host.origin);
	host.undoManager?.stopCapturing();
	const { status } = applyIgnore({
		ytext: host.ytext,
		origin: host.origin,
		registry: host.registry,
		target,
		action,
		reason,
	});
	host.undoManager?.stopCapturing();
	return status;
}
