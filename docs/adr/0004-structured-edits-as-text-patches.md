# ADR 0004: All structured edits are text patches through one function

- Status: accepted
- Date: 2026-12-02

## Context

Besides typing, content changes come from toolbar actions, forms (front matter, block attributes), shorthand expansion, automatic ID assignment and REST writes. If each of these changed the document in its own way, each would need its own invariants, its own undo behaviour and its own authorship tracking.

## Decision

Every structured edit is expressed as a minimal text patch and applied through one function, `applyStructuredEdit()`, which computes a minimal character diff against the current text and applies it to the Yjs text with an origin that identifies the edit.

## Consequences

- One path for all changes: one set of invariants, one undo story (structured edits undo like typing), one attribution story.
- Structured features need a serialiser that produces canonical text for their part of the document, and tests that the patch is minimal (so concurrent edits elsewhere are not disturbed).
