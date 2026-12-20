# ADR 0048: The visual↔source bridge on a Tiptap headless model, with state-vector anti-entropy

- Status: accepted
- Date: 2026-12-09

## Context

The protocol's Markdown text is one Yjs text type per protocol, the single source of truth (ADR 0003). The visual editor is a view on that text, and the bridge keeps the two in sync in both directions (block granularity). Before the editors are built, a spike checks that the bridge converges: several simulated clients make random visual edits, source edits, undo and redo while their updates arrive delayed, duplicated and reordered.

Two choices had to be made.

- **The visual model.** The visual editor is Tiptap on ProseMirror (the visual editor of the editors task, Tiptap on ProseMirror). The spike uses Tiptap's schema (`getSchema`) and ProseMirror's state without a mounted view, so it runs in Node and in the browser alike.
- **The convergence model.** The Yjs release candidate pinned by ADR 0001 (`@y/y` 14.0.0-rc.30, which has no stable release yet) was tested without the bridge, with a plain text type and random delivery. With reordering, some updates stayed missing from a replica: after the network drained, 2 to 4 of every 1000 runs ended with the replicas in different states. The state vectors differed, so updates were lost rather than applied in a different order. Re-applying the complete update log, or a full state exchange, repaired every such run. A pairwise state-vector exchange (`encodeStateAsUpdate` with the peer's `encodeStateVector`, the same diff the Yjs sync protocol exchanges on connect) repaired every run tested. Delivery in order per sender and receiver showed no loss in 1000 runs.

With the bridge on top of Yjs, 7 of 10 000 seeded runs diverged before the exchange and none after it.

The spike also found two defects in the bridge itself, both fixed. When the diff of two views overlaps (repeated content), the replacement range must be extended to the end of the start, or ProseMirror's replace never returns. And a visual edit can change the view while the Markdown stays the same (a space typed into a heading's text, where the marker's spaces are not text); nothing must be written then.

## Decision

- The bridge's view is `projectDocument(text)`: one ProseMirror node per top-level block of `parse(text)` (a paragraph or raw block holds its source, a heading holds its text and a `level`). The view is re-projected after every change of the text, whatever its origin, with a minimal ProseMirror replacement.
- A visual edit is a ProseMirror transaction on the view. The blocks it changed are serialised (a heading with its marker) and the minimal difference against the text is applied in one Yjs transaction with the client's origin. Nothing is written when the Markdown does not change.
- Undo and redo of a client's own edits (visual and source) use a Yjs `UndoManager` tracking that client's origin. Remote edits are not undone.
- The Tiptap packages `@tiptap/core` and `@tiptap/pm` are development dependencies (the bundle includes them).
- The convergence invariants are checked after the network has drained and every pair of clients has exchanged its state vector: every client holds the same text, and each visual view equals the projection of that text. The exchange is part of the simulated network, as the Yjs sync protocol is part of the collaboration server.
- Fuzz runs: 500 seeds in `npm test`; 10 000 seeds in the nightly workflow (`npm run test:fuzz`).

## Consequences

- The collaboration server must run the Yjs sync protocol (steps 1 and 2) on every connection and every reconnect, and the clients must exchange state vectors after a reconnect. Anti-entropy beyond reconnects is not needed for the updates the server forwards in order, but a server that forwards out of order must do it. The reliance on this recovery is a known limit of the pinned release candidate: it should be revisited when `@y/y` 14.0 is final, and the fuzz test then checks whether the exchange is still needed.
- The visual view is re-projected from the whole text after every change. This is correct and simple; it costs one parse of the protocol per change. Re-parsing only the changed blocks, as the bridge design describes, is a later optimisation, to be measured with the editor.
- Known limits of the spike, to be solved in the editors: selections and cursors are not mapped yet (they need Yjs relative positions through the block map); a visual "heading" change on a raw block turns its text into a heading, which the editors must prevent.
- The fuzz test is the gate for the bridge: a change to the bridge, the projection or the Yjs version must keep the 500 seeds of `npm test` and the 10 000 of the nightly run converging.

## Amendment (2026-12-20): the user's empty line

Markdown has no empty paragraph, so a view that always equals the projection cannot show the line that Enter starts: it disappeared at once, and nobody could begin a new paragraph in the visual editor. The owner therefore relaxed the invariant.

- The view equals the projection of the text, **apart from one empty paragraph**: the user's empty line. It exists only in that client's view and is never written to the text, so it needs no synchronisation and the convergence of the texts is unchanged.
- The line opens with Enter at the edge of a block, or where an edit leaves the caret in a paragraph without text. Its place is kept as a Yjs relative position (the end of the block before it). It becomes a block of the text when something is typed or inserted in it, and the editor closes it when the caret leaves it.
- The projection never yields an empty paragraph beside other blocks, so an empty paragraph there identifies the line (`emptyLineOf`). Code that matches the blocks of the text with the nodes of the view uses `viewBlocksOf`, or the bridge's methods, which take view indices.
- The fuzz harness opens such lines at random, and closes them before it compares each view with the projection.
