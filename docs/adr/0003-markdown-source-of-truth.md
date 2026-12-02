# ADR 0003: Markdown text is the single source of truth for protocols

- Status: accepted
- Date: 2026-12-02

## Context

A protocol is edited at the same time in a visual editor, a source (text) editor and a preview, by several people. The content must survive every round trip losslessly: front-matter key order, YAML comments, whitespace and a canonical form that diffs well. A collaborative rich-tree model (a CRDT of editor nodes) would make the text editor a lossy projection of that tree: anything the tree cannot represent would be lost or normalised away.

## Decision

The protocol's Markdown text, held in one Yjs text type per protocol, is the single source of truth. The visual editor is a view on that text: a structural bridge keeps the two in sync in both directions, and the visual editor never owns state of its own. Everything else (indexes of todos and motions, the agenda, exports) is derived from the text.

## Consequences

- The text round-trips exactly; the source editor shows what is stored.
- The bridge between text and visual editor is the hardest part of the editor and gets its own fuzz harness (random visual and source edits from several clients must converge, and the visual view must always equal the parse of the text).
- Features that need structure work on the parsed text, not on a separate model.
