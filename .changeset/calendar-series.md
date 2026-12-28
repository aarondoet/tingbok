---
"tingbok": minor
---

Added events that repeat: when you create an event you can let it repeat daily, weekly, monthly or yearly, without an end, until a date or for a number of dates.

Added changing and cancelling events on the page "Events", for what you created in the app. For a series you choose only one date, that date and all following, or the whole series. Everybody who is invited gets a mail.

Added a monthly repeat on the same day of the month for meeting types.

For plugin authors: events of `builtin:calendar` can have a `recurrence`, and `getEvent`, `listDates`, `changeEvent` and `cancelEvent` work on events made with `createEvent`. `@tingbok/plugin-sdk/recurrence` reads and writes recurrence rules, and `RecurrenceBuilder` is the form for them. A handler of `event.before-write` now also sees each later version of an event.
