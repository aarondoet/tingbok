---
title: Meetings
order: 10
audience: user
---

# Meetings

The **Meetings** plugin plans the next meeting of a meeting type from the protocol that precedes it. It is enabled on the first start, like the other built-in plugins. It works on its own; when the **Calendar** plugin is enabled as well, meetings also appear in calendars.

## Writing a meeting

A protocol can contain a **meeting** block. Its front matter gives the date and time, and optionally a title, a location, an online meeting URL and a pre-filled agenda. Notes below the block are ordinary text. The page, the PDF and other exports show all of it.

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
- **url** is the link to an online meeting, from any provider (BigBlueButton, Jitsi, Zoom, Teams). Only `https` links without a user name or password are accepted, up to 2000 characters. This plugin does not create rooms; another plugin can (see below).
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

- **Push meetings to calendars** (per meeting type, on by default) turns the events on or off. An event has the title of its meeting block, or else the name of the meeting type; when the type is renamed, the events from today on follow. A planned meeting is shown as tentative, and a meeting that has started or been published as confirmed.
- **Calendar audience** (per meeting type) chooses who receives the events: everyone who can read the type (the default), or the groups listed under **Calendar groups**. The team calendar of a meeting type is its **Shared calendar**, chosen on the same page under **Calendars**; it receives the meetings with either audience. Without any group, only the shared calendar receives them. When the access lists of the meeting type change, the events of the meetings from today on follow: new readers receive them, and they are removed from the calendars of people who may no longer read the type (or marked as cancelled there, if the administrator chose that for removed events). Past events stay as they are.
- **Invite the expected members by mail** (per meeting type, on by default) invites the members of the type's expected group, which is set in the **Attendance** section, to each planned meeting. Each gets a mail with links to accept, decline or answer maybe, also without an account, another one when the meeting is moved, and one when it is cancelled. The answers show in the attendance panel of the planned protocol. When the group changes, the coming meetings follow. Once a meeting has started, its list stays as it is. Without **Push meetings to calendars**, only the invited members get the event. Switch this off when a rule of the type already sends invitations, or members get two mails.

The online meeting URL is written to the event as its URL, except for events that go to everyone. When the URL of a meeting changes, its event is rewritten.

When one of these settings or the type's default URL changes, the events of the type's meetings from today on follow shortly after: they are rewritten, or removed for people who should no longer receive them. Events of past meetings stay as they are. When only the URL of another plugin changes, the events follow at their next update.

Without the Calendar plugin, the calendar settings have no effect and meetings still work.

## The online meeting URL

A meeting uses the **url** of its block. Without one, a plugin that runs online meetings, such as **Online meetings**, can supply the URL; otherwise the meeting uses the type's **Default online meeting URL** (a per-meeting-type setting, empty by default). Both also apply to meetings created by a recurrence. With the **Mail** plugin enabled, the ICS file of an invitation carries the URL.

A URL in a block is part of the text of the protocol, so everyone who can read that text can read it there. A supplied or default URL is never written into the text. The card, the dashboard list, the calendar events and the invitations are the places that offer it as a link.

## Approving the minutes

The minutes of a published protocol are usually approved later, at the next meeting. The approval is recorded beside the protocol; it never changes the published text.

- **The badge** under the title of a published protocol shows the state to everyone who may read it, on the protocol page and on the public page: *Minutes not yet approved*, *Minutes approved on* a date, *Minutes approved by circulation*, or, after a change, *… but changed since*. When the approval names the protocol of the approving meeting, readers who may read that protocol get a link to it.
- **The Approval of the minutes panel** below a published protocol lets everyone who may edit the protocol set the approval. It needs JavaScript. The choices are:
  - **At a meeting**: the date of the approval (not before the meeting itself) and, optionally, the protocol of that meeting, chosen from the later protocols of the same meeting type.
  - **By circulation**: an optional reference, such as the date of the written vote. Only editors see the reference; the badge does not show it.
  - **By an approval motion** (with the **Motions** plugin enabled): a motion of the same meeting type raised on or after the meeting. The approval then follows the motion: once the motion is accepted, the minutes count as approved on the date of the protocol that accepted it; if it is declined, undecided again or deleted, they count as not approved. Only decisions in the public text of a published protocol count: a decision in a draft counts once that protocol is published. Setting the approval by hand removes the link to the motion.
  - **Not approved** clears the approval.
- **Republishing.** Unpublishing keeps the approval. When the protocol is published again with a different public text, the approval is marked as changed since, until an editor sets it again. Publishing the same text again keeps it as it was.
- **Webhooks** can subscribe to `builtin:meetings/protocol.approval-changed`. Its data holds the protocol's ID, the state (`approved`, `circulation`, `stale` or `unapproved`) and, for an approval at a meeting, the date and the ID of the approving protocol, never any text. Every change is also written to the audit log.
- **An objection by another plugin.** An installed plugin can refuse an approval and give its reason. The panel shows the reason instead of saving. When an approval motion was accepted, the minutes stay unapproved and the panel shows the reason until an editor sets the approval again.
- **An agenda item for the approval**: add "Approval of the previous minutes" to the meeting type's *Agenda before the protocol's own items*, and every new protocol of the type starts with it.
- The PDF stored at publication is not changed by a later approval, so it carries no badge.

## Settings

- **Recurrence horizon (days)** (administrator, instance-wide): how far ahead the planned protocols of recurring types are created, from 1 to 366 days.
- **Default online meeting URL**, **Plan the next meeting at each compile of a draft**, **Push meetings to calendars**, **Calendar audience**, **Calendar groups** and **Invite the expected members by mail** (per meeting type): on the page of the meeting type, under **Meetings**, for everyone who manages the type. They are saved with the page's **Save settings** button and need JavaScript. The calendar settings are shown only while the Calendar plugin is enabled. The field for the groups suggests those on the type's access lists; any other group can be typed, exactly as the sign-in names it.

## Webhooks for meetings

Webhooks can subscribe to `builtin:meetings/meeting.planned`, `builtin:meetings/meeting.moved` and `builtin:meetings/meeting.cancelled`. They report every planned protocol, whether a meeting block, a recurrence or a person planned it: when it is created, when its date, time or place changes, and when it is deleted before the meeting started. The data holds the IDs of the protocol and its meeting type, the date and the place, and for a moved meeting also the date and place before; never the title or the URL.

## In the data export

An administrator's data export contains the data sets `meetings` (each meeting block with the protocol it planned) and `approvals` (the approvals of minutes). The age of a meeting counts from its date, the age of an approval from the date of its protocol.
