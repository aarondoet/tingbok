---
name: add-block-type
description: Add a block type (fence, inline token or task-line extension) to the document format through the syntax contribution contract, with golden and property tests.
---

# Add a block type

Read `.claude/rules/document-format.md` first. Block types are contributions; core and plugins register them the same way.

1. **Write the tests first** in the contributing module (`src/lib/syntax/...` for core, the plugin's `syntax/` folder for a plugin):
   - golden files: input Markdown → parsed tree → canonical Markdown, including whitespace, YAML comments and key order;
   - the reference examples for the user docs and the cheat sheet;
   - lint cases (every rule's positive and negative example);
   - nesting: where it may appear (`inside.allow`), including `core/internal` only if it may appear inside internal parts;
   - a fast-check property: `serialise(parse(x))` is stable and canonicalisation is idempotent.
2. **Contribute it:** id, grammar (fence info string, attributes or inline token), attribute schema (Valibot), nesting rules, canonical serialisation, preview and PDF rendering, lint rules, and the visual editor's node view if it has one.
3. **Structured edits** to it go through `applyStructuredEdit()` as text patches, never by editing a parallel structure.
4. **Docs:** add it to the syntax reference and the cheat sheet in `en` and `de` (CI checks that the cheat sheet covers every registered block type).
5. Run `npm run verify`; the bridge fuzz harness must stay green (`bridge-fuzz-debug`).
