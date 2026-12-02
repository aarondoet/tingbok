---
paths:
  - "src/lib/syntax/**"
---

# Document format

- The protocol's **Markdown text is the single source of truth.** The visual editor is a view on it, and every structured edit (toolbar, forms, shorthand, ID assignment, REST writes) is a text patch through one function, `applyStructuredEdit()`.
- The syntax engine (`src/lib/syntax/`) is **isomorphic and pure**: no I/O, no `Date`, no globals. It runs on the server and in the browser.
- **Lossless and canonical:** parsing then serialising returns the same text for canonical input (key order, YAML comments and whitespace survive). Canonicalisation is idempotent.
- Block types are contributions (core or plugin) registered through the syntax contribution contract: a grammar, a Valibot schema for the attributes, nesting rules (`inside.allow`), rendering for preview and PDF, and lint rules. Follow the `add-block-type` skill.
- **Internal scopes fail closed.** A brace group containing the bare word `internal` is internal even if malformed; an unterminated `internal` fence runs to the end. `redactInternal` is pure, idempotent and hides size (one placeholder per outermost scope). See `confidentiality.md`.
- **Tests first.** Golden tests for parse/serialise/canonicalise, property tests (fast-check) for round-trips, and the reference examples of every block type. 100% coverage.
