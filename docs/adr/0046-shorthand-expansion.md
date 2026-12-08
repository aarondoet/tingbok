# ADR 0046: Shorthand expansion: a pure expander and two contract additions

- Status: accepted
- Date: 2026-12-08

## Context

Editors turn a one-line abbreviation into the canonical block when the author presses Tab, for example `todo Send minutes @anna due:fri #board` or `meeting 12.12. 18:00 @room2 agenda:Opening,Budget`. The abbreviation is replaced on expansion and never reaches the file. The same expansion must run in the source editor and the visual editor, on the server and in the browser, so it is a pure function in the syntax engine.

Three things need decisions beyond the token grammar:

- Relative dates (`fri`, `+1w`, `today`) need today's date. The expander takes no clock, and its context carried only the locale and the time zone.
- `@name` can mean an assignee in one type and a location in another. The abbreviation declared no field for it.
- A time after a date (`12.12. 18:00`) must land in the datetime field the date sets. A positional pattern maps one match to one field, so the time has no field of its own.

## Decision

**The expander is `expand(line, registry, ctx)`** in `src/lib/syntax/expand.ts`. It returns `{ ok: true, node, text, resolved, warnings }` or `{ ok: false, reason }`. `text` is the canonical text of the node (the shared serializer's output), and `resolved` lists each value the expander converted, so the ghost preview can show the resolved date. The node is the one `toNode` returns, validated first against the type's schema.

**Tokens.** The first word names the type or its abbreviation (case-insensitive). A `?` after that word sets `status` to `waiting`. Then, in order:

- `key:value` sets a schema field. Quoted values may hold spaces. A list field splits on commas outside quotes. A key that is not in the schema is a warning and the token is dropped.
- `#tag` adds to the `tags` field.
- `@name` writes the field the abbreviation declares as `mention`. A list field takes several values; without a declared field it is a warning.
- An enum word sets the field the abbreviation's `enums` map names, to the word itself.
- A positional pattern declared by the plugin sets its field to the token, through the field's resolver.
- A time of day (`H:mm`) completes the date of the field named by `timeField`, whatever order the tokens came in.
- Any other word is free text and becomes the body. Text after `: ` is the body too; the free text before it comes first.
- Lines after the first are appended to the body.

**Field resolvers.** A plugin's `resolvers[field]` runs first. Otherwise a field whose schema is a `PlainDate` or `PlainDateTime` uses the core date resolver, which accepts:

- `YYYY-MM-DD`;
- `today` and `tomorrow`;
- a weekday in English (`fri`, `friday`) or in the context's locale, meaning the next such day strictly after today;
- `+<n>d`, `+<n>w` and `+<n>m` from today, where `m` is calendar months clamped to the end of the month;
- `D.M.` in the locale's order (day first where the locale's date format puts the day first, otherwise month first), meaning the next such date on or after today; February 29 skips years without it.

The locale's weekday names and day order come from `Temporal` formatting in the context's locale, not from a table. Other fields keep the raw text, and the schema decides whether it is valid.

**Contract additions** in `@tingbok/plugin-sdk`:

- `ExpandContext` is `Context` plus `now: Temporal.Instant`. The caller passes the clock's instant; `timeZone` gives the zone for "today".
- `Abbreviation` gains `mention?: string` (the field `@name` writes) and `timeField?: string` (the datetime field a time of day completes).

**Validation.** Unknown keys are dropped with a warning and never reach the schema, because a non-strict Valibot object would strip them silently. A failure returns the reason and leaves the abbreviation text unchanged. The result carries no ID; the ID is assigned on save.

**Forms.** `abbreviation.form` decides the output: `fence` (the default) passes the validated data to `toNode`; `taskline` builds a list item with the checkbox state from `status`, the other fields as attributes, and the body as the text. A taskline body with a line break fails with a reason.

## Consequences

- Plugins can declare `mention` and `timeField` without new hooks. Their existing `resolvers` keep working, and the default date resolver covers the common date fields.
- The clock is explicit in the context, so tests drive every relative date with a fake clock and the same inputs always give the same output. Callers must pass `now` on every call; a missing `now` is a type error.
- Weekday names and the day order follow the locale through `Temporal`. A locale whose formatter gives an unusual order is handled by the same rule, but its results must be checked by golden tests when such a locale is added.
- The core date resolver does not know a plugin's own date words. A plugin that needs more declares its own resolver for the field.
- Changing the expander's token grammar, or adding a resolver rule, changes what the editors produce. The golden tests pin the current output and must change with it.
- The datetime codec `vPlainDateTime` accepts the document's `YYYY-MM-DD HH:mm` form as well as the ISO `T` form. Its earlier test that rejected the space form was changed with it, because the expander validates the text the front matter holds.
