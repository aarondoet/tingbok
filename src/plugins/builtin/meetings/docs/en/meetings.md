---
title: Meetings
order: 10
audience: user
---

# Meetings

The **Meetings** plugin plans the next meeting of a meeting type from the protocol that precedes it. It is enabled on the first start, like the other built-in plugins. It works on its own; when the **Calendar** plugin is enabled as well, meetings also appear in calendars.

## Writing a meeting

A protocol can contain a **meeting** block. Its front matter gives the date and time, and optionally a title, a location, an online meeting URL and a pre-filled agenda. Notes below the block are ordinary text.

````markdown
```meeting
date: 2027-02-01 19:00
title: Board meeting
location: Room 2
url: https://meet.example.org/board
agenda:
  - Budget
  - Plans
```
````

- **date** is required: a day (`2027-02-01`), or a day and a time (`2027-02-01 19:00`).
- **title**, **location**, **url** and **agenda** are optional.
- **url** is the link to an online meeting, from any provider (BigBlueButton, Jitsi, Zoom, Teams). Only `https` links without a user name or password are accepted, up to 2000 characters. The plugin does not create rooms.
- A meeting gets its number (`N-1`, `N-2`, …) when the protocol is compiled, so it is not known while the block is being typed.

## What happens to a meeting

- **When the protocol is published**, the meeting becomes a **planned protocol** of the same meeting type, with the date, title, location and agenda of the block. Publishing again does not create a second one: a changed date or location updates the same planned protocol.
- **When the type's "Plan the next meeting at each compile of a draft" setting is on**, compiling a draft also creates or updates the planned protocol. It is off by default, so drafts create nothing until publication.
- **When a meeting block is removed** and the protocol is compiled again, its planned protocol is deleted, as long as it is still planned. Once it has started, it stays as an ordinary protocol and is no longer linked to the block.
- **For a meeting type with a recurrence**, planned protocols are created ahead for each coming occurrence, the number of days set by the administrator (14 by default).

## The Next meeting card

The sidebar of a protocol shows a **Next meeting** card with the planned meetings that come from its meeting blocks. Readers who may read the planned protocol's internal parts also get a link to it. Other readers see the date, title and location only. The **Join online** link is shown with the link to the planned protocol, to readers of its internal parts.

## The dashboard

The dashboard shows a **Next meetings** list: the planned meetings of every meeting type you may read, soonest first, with their title and location. A link to the planned protocol is shown only to readers of its internal parts; other readers see the date, title and location only. The **Join online** link is shown with that link, to readers of internal parts.

## Calendars

With the **Calendar** plugin enabled, each meeting also becomes an event in calendars:

- **Push meetings to calendars** (per meeting type, on by default) turns the events on or off. A planned meeting is shown as tentative, and a meeting that has started or been published as confirmed.
- **Calendar audience** (per meeting type) chooses who receives the events: everyone who can read the type (the default), or the groups listed under **Calendar groups**. A meeting type's shared calendar is chosen in the calendar settings.

The online meeting URL is written to the event as its URL, except for events that go to everyone. When the URL of a meeting changes, its event is rewritten; when only the type's default changes, the events follow at their next update.

Without the Calendar plugin, the calendar settings have no effect and meetings still work.

## The online meeting URL

A meeting uses the **url** of its block. A meeting without one uses the type's **Default online meeting URL** (a per-meeting-type setting, empty by default), which also applies to meetings created by a recurrence. With the **Mail** plugin enabled, the ICS file of an invitation carries the URL.

The URL is written in the text of the protocol, so everyone who can read that text can read it there. The card, the dashboard list, the calendar events and the invitations are the places that offer it as a link.

## Settings

- **Recurrence horizon (days)** (administrator, instance-wide): how far ahead the planned protocols of recurring types are created, from 1 to 366 days.
- **Push meetings to calendars**, **Calendar audience**, **Calendar groups**, **Default online meeting URL** and **Plan the next meeting at each compile of a draft** (per meeting type).
