---
"tingbok": minor
---

Added `ctx.protocols.find({ typeId, status, dateFrom, dateTo, after, limit })` to the plugin SDK. It lists protocol summaries (no text and no internal titles), ordered by date and then id, and returns a `next` cursor while there are more. Planned protocols are included, and their date is taken from the slug when they have no start yet. A plugin that shows a summary to a reader still checks that reader with `ctx.access` first.
