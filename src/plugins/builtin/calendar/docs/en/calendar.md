---
title: Calendar
order: 10
audience: user
---

# Calendar

The **Calendar** plugin connects calendar accounts, sends the app's events (such as meeting dates and todo deadlines) to them, and lets each person choose which events they receive. Other plugins use it to send events; nothing else in the app talks to calendar servers.

## Your calendar accounts

Open **Settings → Calendars** to add an account:

- **Service** appears when a plugin adds other calendar services. **CalDAV** is always there; most calendar servers understand it.
- For CalDAV, fill in **Name**, **Server address** (an `https://` address), **User name** and **Password**. The password is stored encrypted and is never shown again; leave it empty when you edit an account to keep the stored one.
- Other services ask for what they need, or send you to their own page to sign in. You then enter your password there, not in the app, and come back to your settings. The way back works once and for an hour.
- **Test connection** signs in and counts the calendars the account can reach, so you can check the settings before you save.

If an administrator switches the plugin of a service off, its accounts stay, but nothing is read or sent until it is on again.

Each calendar of an account has two switches:

- **Show events from this calendar** marks a calendar whose events the app reads. Its events are read-only in the app and appear under **My upcoming** (see below).
- **Send events here** lets the app write events into the calendar.

One calendar is your **default**. It must receive events.

## What you receive

Under **What you receive** you see each kind of event the app can send, such as meeting dates or todo deadlines. Switch a kind on or off, and choose the calendar it goes to: **My default calendar**, or any calendar that receives events. Each kind starts switched on or off as the app defines it.

## My upcoming

The dashboard shows **My upcoming**: your events for the next 14 days, from the calendars you chose to show. Recurring events appear on each date they happen, and an event that someone changed in a calendar app is marked *Changed in the calendar*. The app fetches changes from the calendar servers at most every five minutes, when a calendar's copy is older than that and someone opens the list. A calendar server that cannot be reached leaves its last copy in place. Events of a shared calendar that is shown appear for every signed-in person.

## Invitations

When you create an event, you can invite people: choose **People and groups** from the people directory, and type **Mail addresses** of others, one per line, with a name if you like. A group stands for the members it has at that moment. Everybody gets a mail with the event as a calendar file and links to accept, decline or answer maybe. Nobody needs an account to answer: the link opens a page that shows the event, and the answer counts once it is sent there. Everybody can change their answer until the event is over.

Attendees see each other's names and answers, never the mail addresses. Somebody invited by address without a name is shown as *Guest*. A person without a mail address gets no mail.

The page **Events** in the navigation lists your open invitations, which you can answer there, and the coming events you created, with the answers so far. If you have an account and a calendar that receives events, an event that invites you is also written there, unless you decline. The kind **Events you are invited to** under **What you receive** switches this off.

Another date, time, place or title is sent to everybody as a change, and a cancelled event as a cancellation. After a change of the date or time everybody is asked again. The buttons that some mail programs show for an invitation do not reach the app; use the links.

Invitations need mail to be set up. Until it is, nobody gets one, but the page **Events** shows them. You can create 20 events an hour that invite people by address.

## Events that repeat

Tick **The event repeats** in the form of a new event to make it a series: every day, week, month or year, every so many of them, and without an end, until a date or for a number of dates. The series begins at the start you entered, and the form shows its first dates. In your calendar it is one event that repeats. It keeps its time of day when the clocks change.

## Changing and cancelling your events

The page **Events** lists the coming events you created. **Change event** opens the form with what the event says now, and **Cancel event** calls it off. For a series you choose which dates you mean:

- **Only this date** changes or cancels one date. The others stay as they are.
- **This date and all following** ends the series before that date and begins a new one with your changes. The earlier dates keep what they said.
- **The whole series** changes every date. Dates you changed one by one before keep what is different about them.

A date of a series has no attendees of its own: everybody is invited to the whole series, and one answer counts for all its dates. After a change everybody who is invited gets one mail that says how the series repeats and which dates differ. After a change of one date the answers stay; when the whole series moves to another day or time, everybody is asked again.

You can change only what you created in the app. Events from a connected calendar are read-only here, so change those in your calendar app. The other way round, a change you make to an event of the app in a calendar app is overwritten when the event changes here.

## The Upcoming block

A protocol shows the events of shared calendars with a block whose fence name is `upcoming` (or `calendar`). Its front matter sets the window and the calendars:

````markdown
```upcoming
range: P7D
from: protocol
calendars: [type]
max: 20
```
````

- `range` is the length of the window, as an ISO duration. The default is `P30D`.
- `from` is where the window starts: `protocol` (the protocol's date, the default), `now`, or a date such as `2027-03-01`.
- `calendars` lists shared calendars by ID. `type` stands for the meeting type's shared calendar. A block can show only shared calendars: one that names your own calendar is refused when the protocol is saved or published.
- `max` limits the number of events shown.

While the protocol is a draft, the block shows its events live. **Capture now** writes the current list into the block's body, and saving or publishing the draft captures it again. A published protocol shows the list as it was captured. **Add event** creates an event in a shared calendar, and the new event appears in the block at once.

## Your calendar feed

Under **Calendar feed** on your calendar settings page you get a subscription link for a calendar app that reads subscriptions. It needs no calendar account of your own. The feed lists the events you receive: those named to you, to one of your groups, or to everyone, in the kinds you switched on. Events of your other calendars are not in it.

The link is shown once, when you create or rotate it. Copy it then: a `webcal://` address opens in most calendar apps, and the `https://` address below it works everywhere else. **Rotate link** replaces the link, and the old one stops working at once. **Turn off feed** does the same and leaves no feed. Calendar apps refresh a subscription at their own pace.

A removed event follows the administrator's setting: it is left out, or kept as cancelled. Events on shared calendars are not in personal feeds; the team receives them through the shared calendar.

## Shared calendars (administrators)

Under **Settings → Calendars** an administrator can add **shared accounts** for team calendars, with the same settings as a personal account, and mark their calendars as receiving events.

An administrator also chooses what happens **when an event is removed**: delete it from the calendars, or keep it and mark it as cancelled (`STATUS:CANCELLED`). Keeping it leaves a record of the event for the people who received it.

Everyone who manages a meeting type can choose its **Shared calendar** on the meeting type's page, under **Calendars**: the team calendar that receives the events of that type meant for everyone who shares it, such as its meetings. Only a calendar of a shared account that receives events can be chosen. A meeting type without one sends nothing to a shared calendar.

When the choice changes, the type's events from today on move to the new calendar: they are written there and removed from the old one, as the setting for removed events says. Past events stay where they are. The section needs JavaScript and is saved with the meeting type's **Save settings** button.

## How events are kept up to date

An event the app sends is written to each calendar once and then updated in place, so a change to the event replaces the same calendar entry and does not create a duplicate. When the app changes an event, it overwrites any edit someone made to that entry in a calendar app. Edits made in a calendar app never change the meeting or the todo the event came from.

If someone changed an entry in a calendar app, the app's version replaces that change, and the event is flagged *Changed in the calendar* until the next write of the event. An entry that was removed from the server is written again on the next change.

Use **Resync all** (administrators) to send every event again, for example after a server was replaced.

## Server addresses

This applies to CalDAV; the plugin of another service says itself which hosts it talks to. A calendar server address must be an `https://` address without a user name in it, and its host must resolve to public addresses only. This protects the instance from being used to reach its own internal network. An instance administrator can allow private addresses, for example a calendar server on the local network, by naming its host in `CALDAV_ALLOW_PRIVATE`, such as `CALDAV_ALLOW_PRIVATE=calendar.lan`, or every private address with `CALDAV_ALLOW_PRIVATE=*`. A plain `http://` address is accepted only for a host the administrator names with an `http://` entry, such as `CALDAV_ALLOW_PRIVATE=http://calendar.lan`, because the password is then sent unencrypted.

## For other plugins

Plugins write events through the exports of `builtin:calendar`:

- `registerSourceKind` declares a kind of event (with its label and whether it is on by default) for people to choose. Call it in `ctx.plugins.extend`, so that every instance knows the kind.
- `upsertEvent` writes an event with a stable source key, its title, its start and end as wall-clock dates and times, a location, a description, a status, reminders, and its audience: users, groups, everyone, or the shared calendar. The shared calendar is that of the meeting type the event's context names, or of the type of the protocol it names. Writing the same event again updates it. When another plugin refuses the event, it is removed, and `refused` holds the reason.
- `attendees` of an event are people by their `personId` or others by their `address`, with a `name` if you like. Leaving somebody out of the next `upsertEvent` takes them off the list and tells them. `attendeesOf` lists them with their answers, and the event `builtin:calendar/attendee.replied` reports each new answer. Without an `audience` only the attendees receive the event.
- `recurrence` makes an event a series, in `upsertEvent` and `createEvent`: a `rule` such as `FREQ=WEEKLY;BYDAY=MO`, and `exceptions`, the dates that are left out or say something else. `@tingbok/plugin-sdk/recurrence` reads and writes rules. A rule has `FREQ`, `INTERVAL`, `BYDAY`, `BYSETPOS`, and `UNTIL` (a date) or `COUNT`; anything else is refused.
- `removeEvent` removes an event by its source key. Its attendees are told that it is cancelled, unless you pass `{ notify: false }`.
- `registerProvider` adds a calendar service beside CalDAV. The plugin guide describes it under "A calendar service".
- `createEvent` creates an event in one calendar, for whoever your code acts for: a user needs the right to create events and a calendar they may write to; at system level it is any calendar that receives events. It can have `attendees` too. The answer holds the event's key, for `attendeesOf` and the next functions.
- `getEvent` answers an event that `createEvent` or the form made, `listDates` its coming dates, and `changeEvent` and `cancelEvent` change it: as a whole, or for a series one date (`scope: "this"`) or a date with all following ones (`scope: "following"`). `at` names the date by the start its rule gives, also when it was moved. A user reaches only what they created. When a change makes a new series, the answer holds its key.

A reminder is a number of minutes before the start (`reminders: [{ minutesBefore: 30 }]`, up to four weeks). The calendar app of whoever receives the event shows it; an all-day event starts at midnight. Many calendar apps ignore the reminders of a subscribed feed.

A handler of `builtin:calendar/event.before-write` sees each event before it is written, with the plugin that writes it: those of `upsertEvent` and `createEvent`, and those somebody types into the calendar's form. It changes the title, times, details, reminders, attendees and, for `upsertEvent`, the audience, or refuses the event with a reason. It sees the event again, in its new version, whenever its plugin writes it or its creator changes it, and both parts when a series is split. So a handler must give the same answer for the same event. For a series, `recurrence` holds the rule and the dates that differ.

The `CalendarPicker` component lets a plugin offer a calendar choice; the `EventForm`, `EventList` and `CalendarBadge` components show events and create them. These components need the Calendar plugin; without it, the plugin that uses them should hide them.
