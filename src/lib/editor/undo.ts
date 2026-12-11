/*
 * The undo manager of one client session (SPEC §6.3): one `Y.UndoManager` over a protocol's text that
 * tracks the session's local origin. The visual binding and the structured edits (toolbar, forms,
 * shorthand, quick fixes) write with that origin, so Mod-Z and Mod-Shift-Z in either editor undo and
 * redo the same stack. The source editor's binding writes with its own origin, which its editor adds
 * to this manager (see `source/editor.ts`).
 *
 * Remote changes and system edits (`SYSTEM_ORIGIN`, ID assignment) are not tracked, so no user can
 * undo them, and undoing never reverts another collaborator's text.
 */
import * as Y from "@y/y";

/**
 * How long, in milliseconds, consecutive local edits are merged into one undo step. Typing a burst
 * of characters within this time undoes as one step (Yjs's own default).
 */
export const DEFAULT_CAPTURE_TIMEOUT = 500;

/**
 * The undo manager of a session: it tracks `localOrigin` on `text`. `captureTimeout` is the merge
 * window of `DEFAULT_CAPTURE_TIMEOUT`; tests pass 0 (every transaction is its own step) or a large
 * value so that undo does not depend on the wall clock.
 */
export function createSessionUndo(
	text: Y.Node,
	localOrigin: object,
	captureTimeout: number = DEFAULT_CAPTURE_TIMEOUT,
): Y.UndoManager {
	return new Y.UndoManager(text, {
		trackedOrigins: new Set([localOrigin]),
		captureTimeout,
	});
}
