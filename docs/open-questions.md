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

## Q27: protocol lifecycle details

Decided 2026-12-11 (see `docs/decisions.md`): publishing only from `draft`; `draft → in-progress` allowed; `drafted_at` is set at the first draft and never reset, and `compiled_at` records the latest compile; in `draft` items follow the text only at an explicit compile or at publishing.

