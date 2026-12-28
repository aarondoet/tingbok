# ADR 0090: Attendees of calendar events

- Status: accepted
- Date: 2026-12-28

## Context

Events of the calendar plugin had an audience, which says in whose calendars an event appears, but nobody was asked whether they come. Calendar servers can invite people themselves (CalDAV scheduling, iTIP mails), and mail programs show buttons for such invitations. Not every server does it, it needs a connected calendar, the server shows every address to everybody who is invited, and an event that is copied into the calendars of many people would be invited to once per copy.

## Decision

**Tingbok invites, and answers come back through a link** (owner, 2026-12-27). An event has `attendees`: people of the directory or mail addresses. Each gets one mail through the mail plugin, with the event as a calendar file and links to accept, decline or answer maybe. The link opens a public page, and only sending its form stores an answer, because mail scanners open links on their own.

**Calendar servers are told not to invite.** The calendar text names attendees with `SCHEDULE-AGENT=NONE` and has no `ORGANIZER`, without which a server has nobody to send for.

**Attendees see names, never addresses.** The address field of the calendar text, which the format demands, holds an address that leads nowhere (`<id>@attendee.invalid`). The names are written only to the calendars of the attendees and of whoever created the event, not to shared calendars or to others of the audience.

**The database remembers what each attendee was last told.** One job per event compares it with what the event says now, so quick changes make one mail, a repeated job sends nothing twice, and somebody who is taken off the list is told before their row goes. Another date, time, place or title is worth a mail; another date or time also clears the answers.

**A reply link is a secret.** The database finds it by its hash and keeps it sealed, so that every mail about the event has the same link.

**Planned meetings invite the expected members** (owner, 2026-12-27), those of the group that the attendance plugin knows. The list follows the group while the meeting is planned and stays as it is once it has begun. A switch per meeting type turns it off. The calendar holds the answers, and the attendance panel shows them. An answer never changes the attendance.

**An event somebody creates in the app is kept**, as a source event of the calendar plugin that is bound to its calendar. Until now the app forgot it as soon as it was written. Without this nobody could be told about a change.

Alternatives that were rejected:

- *The calendar server invites*: see the context.
- *A list without mails, with answers set by hand*: the least work, but it only moves the asking elsewhere.
- *An answer with the first click on the link*: link scanners would answer for people.

## Consequences

- The answer buttons of mail programs do not reach the app.
- Without a mail plugin that is set up nobody is told. The page of events shows the invitations to people with an account.
- When a rule of a meeting type also sends an invitation, members get two mails, unless the switch or the rule is turned off.
- The event of a meeting that everyone may read has no meeting URL, so its invitations have none either.
- What the app keeps of an event that is over can be purged by a retention rule (`builtin:calendar/events`).
