# ADR 0091: Events that repeat, and changing one's own events

- Status: accepted
- Date: 2026-12-28

## Context

Events of the calendar plugin had one date. The app read repeating events from connected calendars, but could not write one. Meeting types had recurrence rules, a library behind a validating wrapper (ADR 0049) and a form for them, all inside the host, where no plugin could use them. Whoever created an event in the app could not change it there afterwards, although its attendees wait for news from the app (ADR 0090).

## Decision

**A series is one event with a rule and exceptions.** The rule is the subset of ADR 0049, now also daily and yearly. An exception names a date by the start its rule gives, and either leaves it out or holds everything the date says instead. The calendar text has the same parts (`RRULE`, `EXDATE`, and a component with `RECURRENCE-ID` for each changed date), so a calendar shows one repeating event and not many single ones.

**A series keeps its time of day.** Its calendar text names the time zone and brings a description of it (`VTIMEZONE`) that is made from the runtime's zone data, for twenty years. An event with one date is still written in UTC, as before.

**The creator changes and cancels events in the app** (owner, 2026-12-27). For a series the app asks for which dates: only this one, this and all following, or the whole series. *Following* ends the series before the date and stores a second one, so the earlier dates keep what they said. When the whole series changes, dates that were changed one by one keep what is different about them. Events that are read from a connected calendar stay read-only.

**Attendees belong to the series.** They are invited once, and one answer counts for all its dates. A change of one date tells them and keeps the answers; another day or time of the series asks again. A split makes one mail about the new series, and its file ends the old one as well.

**Two people cannot overwrite each other.** A change names the version of the event it was made from, and is refused when there is a newer one.

**Plugins have the same.** `recurrence` is part of `upsertEvent` and `createEvent`, and `changeEvent`, `cancelEvent`, `getEvent` and `listDates` work on what `createEvent` made, with the rights of whoever the code acts for. Other plugins see each new version before it is stored (`event.before-write`). The rules and their form moved into the SDK (`@tingbok/plugin-sdk/recurrence`, `RecurrenceBuilder`), which amends ADR 0049.

Alternatives that were rejected:

- *One event for each date*: an endless series has no end to write, and a calendar shows it as many events that are not connected.
- *Only this date or all*: simpler, but the change people need most, a new time from some date on, would mean ending the series by hand and creating another.
- *An answer for each date*: it needs a list of dates in the mail and on the page. The attendance of a meeting already records who came on a date.

## Consequences

- A series has at most 2000 dates when it is counted and at most 1000 exceptions, and ends within a hundred years or never.
- The form offers the next 100 dates of a series. A later one can be changed once it is nearer, or by a plugin.
- A series without an end is never over, so a retention rule never purges it.
- The form cannot show every rule a plugin may write. It keeps such a rule and says that the event repeats on the dates of a rule of its own.
- A handler of `event.before-write` sees the same event more than once and must answer the same each time.
- The creator sees the mail address of somebody they invited without a name, to tell guests apart. Attendees still see only a guest.
