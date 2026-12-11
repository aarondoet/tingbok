# ADR 0050: One visual node per registered block type, and the Tiptap editor fuzz in the browser

- Status: accepted
- Date: 2026-12-11

## Context

The visual editor is a view on the protocol's Markdown text (ADR 0003, ADR 0048). ADR 0048 gave the view three node types: a paragraph and a heading that hold their source or text, and a raw block for everything else. The editor needs more than that. Every block type that a plugin registers in the syntax registry (for example a todo fence or a motion fence) must be its own node, so that the editor can show a form for its fields, a node view of its own, an entry in the Insert menu, and the rule that some types may not appear inside an internal part.

A second constraint came up when the fuzz harness was extended to the editor. A Tiptap `Editor` needs a window: constructing one in Node without a DOM fails with `there is no window object available`. The convergence fuzz runs in Node (the unit project of the test layers), so it cannot construct the editor.

## Decision

- **Per-type nodes.** The bridge's schema is generated from the syntax registry: each registered block type with a fence `lang` is a ProseMirror node of its own, named after the type. Its content is the block's source text. Core's node types stay (`paragraph`, `heading`), and `rawBlock` stays for blocks with no registered type and for invalid blocks. The projection `projectDocument(text)` keeps its invariant: the view is the projection of the text at all times, and a visual edit writes only the blocks it changed.
- **Two fuzz levels for the editor.** The convergence fuzz in Node keeps running the Tiptap schema and the ProseMirror state, with no view (ADR 0048), with 500 seeds in `npm test` and 10 000 nightly. A smaller seeded run goes through a real Tiptap editor mounted in Chromium, in the component layer, so that the editor's own transaction path and node views are checked as well. No DOM emulation (jsdom, happy-dom) is added.

## Consequences

- The schema depends on the registry: a change of the enabled plugins changes the node set, so the editor is rebuilt when the registry's fingerprint changes. The projection of a block whose type is not registered stays a raw block, so a text never fails to project.
- Node views are keyed by the node's type name. A plugin's Svelte render replaces only the default view of its type.
- The browser fuzz is slower than the Node fuzz. Its seed count is a deliberate, small number in `npm test` and a larger one in the nightly workflow, and the Node fuzz remains the main evidence for convergence.
- If `@tiptap` gains a headless mode that works without a window, the browser fuzz can be replaced by a Node run; that is worth revisiting when the Tiptap major version changes.
