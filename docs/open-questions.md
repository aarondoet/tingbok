# Open questions

Decisions that are still open. Each one is asked when the first task that depends on it is reached, with the recommendation below as the proposed answer, and never decided silently. Once answered, it moves to `docs/decisions.md` (and an ADR when it is architectural), and is removed from this file.

## Q23: the majority placeholder `M` in motion votes

- **Blocks:** the motions plugin (P8-6).
- **Context:** a vote result may be recorded as "majority" (`M`) instead of exact counts, which some bodies allow and others do not.
- **Options:**
  1. Allowed per meeting type.
  2. Allowed per motion category.
  3. Both, each off by default; `M` is allowed only if the type and the category both allow it.
- **Recommendation:** option 3.

## Q24: the owning meeting type of todos and motions

- **Blocks:** the todos and motions plugins (P8-5, P8-6).
- **Context:** a todo or motion first appears in one protocol and may appear again in later protocols, possibly of other meeting types. Lists and permissions are filtered by meeting type.
- **Options:**
  1. Derived from the first occurrence and fixed; later protocols are appearances.
  2. An explicit field that can move an item to another meeting type (working group).
- **Recommendation:** option 1.

## Q25: todo reminders after creation

- **Blocks:** the todos plugin (P8-5).
- **Context:** open todos can be reminded a number of days after they were created. "Created" can mean the date of the protocol in which the todo first appeared, or the moment it was first indexed.
- **Options:**
  1. The protocol date of the first occurrence; default reminders after `[7]` days.
  2. The first-indexed instant; default `[7]`.
  3. Either, with reminders off by default.
- **Recommendation:** option 1.

## Q26: the one-off todo reminder `remind`

- **Blocks:** the todos plugin (P8-5).
- **Context:** a todo can carry a one-off reminder, written as an absolute time or a relative offset. Documents normally store absolute values only.
- **Options:**
  1. A relative offset stays in the document and is resolved from the instant the protocol first becomes a draft (a deliberate exception to "absolute values on disk"); an instant already in the past is skipped with a warning; per-target and per-user opt-outs are honoured.
  2. Relative offsets are expanded to absolute times when written.
- **Recommendation:** option 1.

## Q27: protocol lifecycle details

Decided 2026-12-11 (see `docs/decisions.md`): publishing only from `draft`; `draft → in-progress` allowed; `drafted_at` is set at the first draft and never reset, and `compiled_at` records the latest compile; in `draft` items follow the text only at an explicit compile or at publishing.

