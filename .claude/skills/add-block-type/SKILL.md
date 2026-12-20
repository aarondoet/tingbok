---
name: add-block-type
description: Add a block type (fence, inline token or task-line extension) to the document format through the syntax contribution contract, with golden and property tests.
---

# Add a block type

Read `.claude/rules/document-format.md` first. Block types are contributions; core and plugins register them the same way.

1. **Write the tests first** in the contributing module (`src/lib/syntax/...` for core, the plugin's `syntax/` folder for a plugin):
   - golden files: input Markdown → parsed tree → canonical Markdown, including whitespace, YAML comments and key order;
   - the reference examples for the user docs and the cheat sheet;
   - lint cases (every rule's positive and negative example), including a dynamic rule's instance and each suppression form (instance comment, scope attribute, block key) and the quick fixes of each rule;
   - nesting: where it may appear (`inside.allow`), including `core/internal` only if it may appear inside internal parts;
   - a fast-check property: `serialise(parse(x))` is stable and canonicalisation is idempotent.
2. **Contribute it:** id, grammar (fence info string, attributes or inline token), attribute schema (Valibot), nesting rules, canonical serialisation, preview and PDF rendering, lint rules, and the visual editor's node view if it has one. Lint rules declare their `id` in the plugin's namespace, `level`, `scope` and `instances`, a pure `check` and optional pure `quickFixes`; the rules of a plugin are described in the "Lint rules" section of `docs/en/plugin-development.md`. A rule without a `check` is reported by the block type's `lintBody`.
3. **Structured edits** to it go through `applyStructuredEdit()` as text patches, never by editing a parallel structure.
4. **Docs:** give the contribution `docs` (a description message in `en` and `de`, an example, and a shorthand line if it has an `abbreviation`); the cheat sheet at `/docs/cheat-sheet` is generated from it, and `npm run docs:completeness-check` fails without it. Mark a field that only the app writes with `v.metadata({ undocumented: true })`. Describe the block in the plugin's guide, and new syntax of core in `docs/<locale>/writing-protocols.md`. A new *core* lint rule is added to `CORE_RULES` with its messages in `en` and `de`, then `npm run docs:rules` writes its heading into both diagnostics pages (`docs/<locale>/diagnostics.md`); write its prose there by hand if it needs any. The unit test `rule-docs.test.ts` fails while the pages are stale.
5. Run `npm run verify`; the bridge fuzz harness must stay green (`bridge-fuzz-debug`).
