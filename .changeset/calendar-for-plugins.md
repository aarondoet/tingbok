---
"tingbok": minor
---

Added reminders to the calendar events that plugins send: a calendar app shows them before the event starts.

For plugin authors: `builtin:calendar` creates single events with `createEvent`, and a handler of `builtin:calendar/event.before-write` changes or refuses an event before it is written. `upsertEvent` now answers with the reason when an event was refused.
