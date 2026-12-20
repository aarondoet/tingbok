# ADR 0066: Block types document themselves in the syntax contribution

- Status: accepted
- Date: 2026-12-20

## Context

The in-app documentation has a cheat sheet that must be generated from the syntax registry, and a test must fail when a block type lacks documentation. A syntax contribution describes how a block is parsed, checked and drawn, but says nothing in words: no description, no example and no shorthand line. A cheat sheet could therefore list names and fields only.

The options were a new field in the plugin contract, a table in core keyed by block type, or a convention in the plugins' Markdown guides. A table in core would name plugins in core and would leave out third-party blocks. A convention in prose cannot be checked by type.

## Decision

1. `SyntaxContribution` gets an optional `docs: { description, example, shorthand? }`. `description` is a message of the plugin, `example` is canonical Markdown, and `shorthand` is a line for a block type that declares an `abbreviation`.
2. `/docs` renders the cheat sheet from the registry of the plugins that run, third-party ones included. The field names come from the Valibot schema. A field that only the app writes carries `v.metadata({ undocumented: true })` and is left out.
3. The registry refuses `docs` on a contribution without a block type, and a `shorthand` without an `abbreviation`. A block type without `docs` is accepted and listed without a description.
4. A test requires `docs` for every built-in block type, parses each example without a blocking diagnostic and expands each shorthand line.

## Consequences

- The change is additive: existing plugins keep working. The syntax contribution is part of a plugin's API snapshot, so `builtin:motions`, `builtin:todos`, `builtin:meetings` and `builtin:calendar` take a minor version each.
- The cheat sheet cannot describe syntax that the instance does not have, and two instances with different plugins show different cheat sheets.
- The examples are not translated: they are code, and the keys in them are English.
