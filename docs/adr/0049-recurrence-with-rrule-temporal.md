# ADR 0049: Recurrence rules expanded by rrule-temporal behind a validating wrapper

- Status: accepted, amended by ADR 0091 (the wrapper is `packages/plugin-sdk/src/recurrence/rule.ts`, exported as `@tingbok/plugin-sdk/recurrence`; `FREQ` can also be `DAILY` and `YEARLY`)
- Date: 2026-12-10

## Context

Meeting types recur on a schedule. A recurrence is stored as `{ rrule, dtstart, exdates }`: `rrule` is a rule string in the iCalendar RRULE syntax, `dtstart` is the start, and `exdates` lists the excluded occurrences. `dtstart` and `exdates` are wall-clock date-times without a zone (the meeting's local time is what people plan with). The rule language is a subset of RFC 5545: `FREQ` is `WEEKLY` or `MONTHLY`; `INTERVAL`; `BYDAY`, with an ordinal prefix for monthly rules (`2TU`, `-1FR`); `BYSETPOS`; `UNTIL` or `COUNT`; and `EXDATE` exclusions. Every expansion must be exact at month ends, in ISO week 53 and across year boundaries.

The project's design planned a small in-repository expansion in `src/lib/time/recurrence.ts`, written on Temporal and tested exhaustively. Before writing it, the available libraries were checked:

- `rrule` 2.8.1 (JavaScript `Date`, last published in 2023) is not Temporal-based. It would bring `Date` values into code that must not use them.
- `ical.js` parses iCalendar and expands recurrences with its own time type. It is aimed at calendar data, not at a rule evaluator for wall-clock values.
- `rrule-temporal` 2.3.1 (MIT, last updated 2026-12-04) implements RFC 5545 on Temporal. Its README describes full support of the rule parts above, including `BYSETPOS`, `WKST`, `EXDATE` and `COUNT`.

A smoke test of `rrule-temporal` 2.3.1 in a scratch project, run before the choice was made, checked the behaviours the project relies on:

- `INTERVAL=2;BYDAY=MO` from a Monday counts whole weeks from the start (`2026-12-21` is followed by `2027-01-04`), so it crosses the year boundary without a gap.
- `BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1` yields the last weekday of each month, including month ends such as `2027-03-31`.
- `BYDAY=-1FR` yields the last Friday, and `BYDAY=5MO` skips months with only four Mondays.
- An exclusion removes that occurrence, and with `COUNT` the excluded date still uses up the count (RFC 5545 behaviour).
- The library reads exclusions given as the `exDate` option or as a separate `EXDATE` line of an iCalendar text. It did not read an `EXDATE=` part inside the rule string, so exclusions are stored apart from the rule string and passed as the option.
- The library reads the global `Temporal` object and does not import it, so it works only where a `Temporal` global exists. The project's accessor falls back to the polyfill without setting that global.
- The library accepts `COUNT` together with `UNTIL`, which RFC 5545 forbids, and it returns `Temporal.ZonedDateTime` values. Both mean the project's own validation must run before the library is called.

## Decision

- `rrule-temporal` (pinned by the lockfile, caret range in the manifest) expands the rules. It is a development dependency, because the production bundle includes it, and it needs no line in `docs/dependencies.md`.
- `src/lib/time/recurrence.ts` is the only module that imports the library. It:
  - parses the rule string and rejects everything outside the subset: unknown or repeated parts, `FREQ` other than `WEEKLY` or `MONTHLY`, a zero or negative `INTERVAL`, ordinals on weekly rules, ordinals outside -5 to 5 (zero is invalid), `BYSETPOS` outside the valid range, both `UNTIL` and `COUNT`, and malformed dates;
  - converts the wall-clock `dtstart` and the exclusions into a UTC carrier value with the same wall-clock fields, so no time zone is involved and no DST gap or overlap applies. Results are converted back to `Temporal.PlainDateTime`;
  - sets `globalThis.Temporal` to the accessor's Temporal only when the runtime has no native global, before the library is called. Native Temporal is never replaced;
  - exposes `occurrencesBetween(rule, from, to)` and `firstOccurrences(rule, count)`, and encodes and decodes the stored `{ rrule, dtstart, exdates }` form. `exdates` may be absent, which means none.
- Rule semantics follow RFC 5545 where the project's choices below do not say otherwise:
  - `INTERVAL` counts whole weeks from the Monday of `dtstart`'s week, or whole months from `dtstart`'s month. It is not ISO week-number parity, which would leave gaps at year boundaries.
  - `exdates` lists the excluded occurrences as date-times in the same form as `dtstart`, each at `dtstart`'s time. They are not part of the rule string, which holds only the rule parts the library expands.
  - `COUNT` counts the rule's own occurrences; an excluded occurrence still uses up the count.
  - `BYDAY` is optional. A weekly rule without it uses `dtstart`'s weekday; a monthly rule without it uses `dtstart`'s day of the month, and months that lack that day are skipped.
  - A `UNTIL` date without a time includes the whole of that day.
- The user-facing builder edits the four patterns of the design and the end of the rule (`UNTIL` or `COUNT`). It always writes `BYDAY`. `BYSETPOS` and `exdates` are supported by the wrapper and the stored form, but the builder does not edit them yet.
- The builder's preview shows the first five occurrences from `dtstart`.

## Consequences

- The project does not own the expansion algorithm; it owns the subset, its validation and the wall-clock conversion. Behaviour changes in the library are visible in the tests, which assert the expected dates for every rule the project supports, so an upgrade must keep them passing.
- The tests check the library's results against written-out dates: the four patterns, ISO week 53 (`2026` has 53 ISO weeks), month ends, `BYSETPOS`, exclusions with `COUNT`, `UNTIL` as a date and as a date-time, and the wall-clock time across the DST changes of Europe/Berlin.
- The wrapper's validation is what makes the stored data safe. Rules that the library would accept but RFC 5545 forbids, such as `COUNT` with `UNTIL`, are rejected before expansion.
- The rule string holds exactly what the library expands. A rule written by another tool with an `EXDATE` property must be split: its rule part is stored as `rrule`, its exclusions as `exdates`.
- The library returns zoned values. The wrapper's UTC carrier is an internal detail; a later change to the expansion must keep the rule that the results are wall-clock values.
- Revisit this decision if the library stops being maintained, if a later task needs time-zone-aware expansion (the library supports it, but the design does not use it), or if the subset grows beyond what the wrapper validates.
