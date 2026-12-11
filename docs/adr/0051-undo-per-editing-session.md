# ADR 0051: One undo manager per editing session, tracking the session's origin and the source binding's origin

- Status: accepted
- Date: 2026-12-11

## Context

The visual editor and the source editor edit the same protocol text, a Yjs text (ADR 0048). Each user should undo and redo their own edits with the same keys in either editor, and an undo must never revert another collaborator's text.

Before this decision the two editors had separate undo stacks. The visual bridge made its own `Y.UndoManager` that tracked the bridge's origin with a capture timeout of 0 (every transaction is one step). The source editor made its own manager, or used one the caller passed in, with Yjs's default tracked origins.

Two facts constrain the design:

- The source binding (`@y/codemirror` 0.0.0-4, which binds Yjs 14) writes the editor's edits with its own origin: a `YSyncConfig` object that `yCollab` creates for each editor. The caller cannot choose that origin. The binding adds that origin to the undo manager it is given while the editor exists, and removes it when the editor is destroyed. So a manager shared by both editors must track the binding's origin as well as the session's origin.
- The Yjs `UndoManager` tracks only the origins it was given, and merges consecutive local transactions made within its capture timeout (500 ms by default, measured with the wall clock). Structured system edits, such as ID assignment, must not be undoable by a user.

## Decision

- **One manager per session.** `createSessionUndo(text, localOrigin, captureTimeout = 500)` in `src/lib/editor/undo.ts` returns the session's `Y.UndoManager`, tracking `localOrigin`. The visual bridge uses it for its own edits; structured edits and quick fixes write with the same origin, so they undo in the same stack.
- **The source editor shares the manager.** The page passes the session's manager to the source editor (`undoManager`) and to the visual editor (`undoManager`). The source binding tracks its own origin in that manager while the editor exists; the editor does not track it by hand. Mod-Z and Mod-Shift-Z in either editor undo and redo the session's stack.
- **System edits are not tracked.** `SYSTEM_ORIGIN` (in `src/lib/syntax/edit.ts`) is the origin of system edits. `assignIds` always writes with it and takes no origin argument, so a system edit cannot be attributed to a user. The manager does not track it, so no undo reverts an ID that the system assigned.
- **The capture timeout is an option.** It defaults to 500 ms, which merges a burst of typing into one undo step. Tests pass 0 or a very large value, so that a seeded run does not depend on the wall clock.

## Consequences

- The visual bridge's default capture timeout changes from 0 to 500 ms. Typing within half a second undoes as one step, in both editors. Code that needs one undo step per transaction passes its own manager with a timeout of 0 (the convergence harness and the visual fuzz do).
- A writer of the protocol text must use the session's origin for edits a user should undo, and `SYSTEM_ORIGIN` for system edits. Any other origin is neither undone nor, for the source binding, attributed to the session.
- The undo stack belongs to one client session. Two browser tabs of one user are two sessions, and their stacks do not share edits.
- The source binding's origin is added and removed by the binding itself, so a destroyed editor leaves no origin behind in the shared manager. A test checks the removal.
