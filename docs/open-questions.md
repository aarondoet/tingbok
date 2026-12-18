# Open questions

Decisions that are still open. Each one is asked when the first task that depends on it is reached, with the recommendation below as the proposed answer, and never decided silently. Once answered, it moves to `docs/decisions.md` (and an ADR when it is architectural), and is removed from this file.

## Q40: confirm the group refresh scheduling choices (P2-16)

The background group refresh (P2-16) made two choices while implementing. (a) The first sweep tick only starts the clock, so the first run comes one interval after the first start. (b) The schedule is a per-minute cron plus the stored last-run time, not a cron expression derived from the interval.

- Option 1: confirm both as built. **(Recommended.)**
- Option 2: run the first refresh at the first tick instead.
- Option 3: derive a cron expression from the interval.

## Q41: a guest left unreferenced after a failed indexing transaction (P8-1)

The people plugin creates a guest in the ID pass. If the protocol's indexing transaction then fails, the guest stays unreferenced.

- Option 1: accept it and document it. **(Recommended.)** Unreferenced guests are harmless and visible to admins.
- Option 2: create the guest inside the indexing transaction, which means the people plugin must join it.

## Q42: how the "everyone" audience fans out in the calendar (P8-8)

A meeting type open to everyone writes one calendar row per user. With many users, the meetings handlers pass the 5-second hook timeout. The end-to-end journey switches calendar push off for its type to avoid this.

- Option 1: fan out the everyone audience in batches, outside the hook. **(Recommended.)**
- Option 2: keep push off for public types and document the limit.

## Q43: title of the meetings dashboard widget and both lists (P8-8)

The meetings plugin's dashboard widget is titled "Next meetings". The core dashboard already lists upcoming protocols under "Upcoming meetings".

- Option 1: title the widget "Next meetings" and keep both lists. **(Recommended.)**
- Option 2: merge the two lists into one.

## Q44: an Internal mark on a single list item (P5-7)

The spec has an Internal mark on single list items. It is not built: a list block is wrapped in an internal fence instead.

- Option 1: build the single-item mark as the spec describes. **(Recommended.)**
- Option 2: accept the fence form and record the deviation.

## Q45: PDF fonts and plugin `pdf.section` partials (P7-1)

PDF exports name a system font stack; no font is embedded. The `pdf.section` partials of plugins have no mechanism yet.

- Font option 1: embed a bundled font so that exports look the same everywhere. **(Recommended.)**
- Font option 2: keep the system stack and document it.
- Section option 1: build `pdf.section` in a named later task. **(Recommended.)**
- Section option 2: drop it from the plugin contract.
