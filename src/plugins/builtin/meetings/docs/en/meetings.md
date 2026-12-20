---
title: Meetings
order: 10
audience: user
---

# Meetings

The **Meetings** plugin plans the next meeting of a meeting type from the protocol that precedes it. It is enabled on the first start, like the other built-in plugins. It works on its own; when the **Calendar** plugin is enabled as well, meetings also appear in calendars.

## Writing a meeting

A protocol can contain a **meeting** block. Its front matter gives the date and time, and optionally a title, a location and a pre-filled agenda. Notes below the block are ordinary text.

````markdown
```meeting
date: 2027-02-01 19:00
title: Board meeting
location: Room 2
agenda:
  - Budget
  - Plans
```
````

- **date** is required: a day (`2027-02-01`), or a day and a time (`2027-02-01 19:00`).
- **title**, **location** and **agenda** are optional.
- A meeting gets its number (`N-1`, `N-2`, …) when the protocol is compiled, so it is not known while the block is being typed.

## What happens to a meeting

- **When the protocol is published**, the meeting becomes a **planned protocol** of the same meeting type, with the date, title, location and agenda of the block. Publishing again does not create a second one: a changed date or location updates the same planned protocol.
- **When the type's "Plan the next meeting at each compile of a draft" setting is on**, compiling a draft also creates or updates the planned protocol. It is off by default, so drafts create nothing until publication.
- **When a meeting block is removed** and the protocol is compiled again, its planned protocol is deleted, as long as it is still planned. Once it has started, it stays as an ordinary protocol and is no longer linked to the block.
- **For a meeting type with a recurrence**, planned protocols are created ahead for each coming occurrence, the number of days set by the administrator (14 by default).

## The Next meeting card

The sidebar of a protocol shows a **Next meeting** card with the planned meetings that come from its meeting blocks. Readers who may read the planned protocol's internal parts also get a link to it. Other readers see the date, title and location only.

## The dashboard

The dashboard shows a **Next meetings** list: the planned meetings of every meeting type you may read, soonest first, with their title and location. A link to the planned protocol is shown only to readers of its internal parts; other readers see the date, title and location only.

## Calendars

With the **Calendar** plugin enabled, each meeting also becomes an event in calendars:

- **Push meetings to calendars** (per meeting type, on by default) turns the events on or off. A planned meeting is shown as tentative, and a meeting that has started or been published as confirmed.
- **Calendar audience** (per meeting type) chooses who receives the events: everyone who can read the type (the default), or the groups listed under **Calendar groups**. A meeting type's shared calendar is chosen in the calendar settings.

Without the Calendar plugin, the calendar settings have no effect and meetings still work.

## Settings

- **Recurrence horizon (days)** (administrator, instance-wide): how far ahead the planned protocols of recurring types are created, from 1 to 366 days.
- **Push meetings to calendars**, **Calendar audience**, **Calendar groups** and **Plan the next meeting at each compile of a draft** (per meeting type).
