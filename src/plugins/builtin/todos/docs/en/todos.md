---
title: Todos
order: 10
audience: user
---

# Todos

The **Todos** plugin follows tasks from protocol to protocol. It is enabled on the first start, like the other built-in plugins. It works on its own. With the **People** plugin, todos have assignees; with **Calendar** and **Mail** as well, their deadlines reach calendars and reminders are mailed.

## Writing a todo

A task line is a todo:

```markdown
- [ ] Paint the shed {assignees=anna due=2027-04-01}
- [/] Order paint
- [?] Ask the landlord {waiting="their answer" since=2027-03-02}
```

The box gives the status: `[ ]` open, `[/]` in progress, `[?]` waiting, `[x]` done, `[-]` closed. A todo has exactly one status.

A longer todo is a **todo** block, with its settings at the top and any text below:

````markdown
```todo
---
status: open
assignees: [anna, board]
due: 2027-04-01
tags: [garden]
---
Paint the shed.

Buy the paint first.
```
````

| Setting | Meaning |
| --- | --- |
| `assignees` | Name handles of people or people groups. |
| `due`, `start` | Dates (`2027-04-01`). |
| `waiting`, `since` | What a waiting todo waits for, and since when. |
| `tags` | Words to filter by. |
| `remind` | One extra reminder, see below. |

Once a task no longer fits on one line, the editor writes it as a todo block at the next change of it.

## Numbers, drafts and later protocols

A todo gets its number (`T-1`, `T-2`, …) when its protocol is compiled, so not while you type. Until its first protocol is published, it is marked **Draft**. It already works like any other todo: reminders and deadline events run from the compile on.

Write the number to talk about a todo again, and to change it: `- [x] {#T-1}` in a later protocol marks it done. What a later protocol leaves out stays as it was. `[[T-1]]` only refers to it. Never type a number that no todo has been given yet: that is an error, which blocks publishing, and it creates no todo.

Removing a todo from the protocol it started in, and compiling again, deletes it, unless a later protocol still holds it. Mails already sent cannot be called back.

A todo belongs to the meeting type of the protocol it started in.

## Changing a todo outside of a protocol

You do not have to wait for the next meeting to tick something off. In the todo lists and on a todo's own page:

- The people a todo is assigned to, directly or through a people group, can change its **status**.
- Those who may edit the protocols of the todo's meeting type can also change its assignees, dates, tags and what it waits for, with **Change** on the todo's page.

The text of a todo stays as the protocol has it. The protocols themselves are not changed, so a published one keeps saying what was agreed in the meeting. The todo's page lists who changed what and when, under **Changed outside of protocols**.

**The newest entry counts.** What somebody writes into a protocol after such a change applies again. A line that already stood in a protocol and was not touched since does not: a todo you tick off today stays done, even if the agenda of the next meeting already lists it as open.

## Where to find todos

- **My todos** and **All todos** (in the menu), filtered by status, assignee, tag, due date and meeting type. "All todos" shows the number of open todos of each meeting type.
- A todo's own page lists every protocol it appears in, with its status there.
- The sidebar of a protocol lists its todos. Editors can **insert the open todos from earlier protocols** of the same meeting type under an agenda item.
- The dashboard shows your next open todos.
- A **todos** block lists the todos of earlier protocols, for example on an agenda:

````markdown
```todos
status: [open, waiting]
type: BM
tag: garden
```
````

`status`, `assignee`, `tag` and `type` (a meeting type's short name) each take one value or a list. In a PDF, the block shows what matched when the PDF was made.

## Internal todos

A todo whose latest occurrence is in an internal part is shown only to readers of that protocol's internal parts. A public todo never shows text written in an internal part. A change made outside of a protocol while the todo was internal is shown to the same readers only.

**Reminder mails and calendar events are not filtered this way.** Everyone a todo is assigned to gets its text, even from an internal part, and even without access to the protocol. Keep that in mind before you assign an internal todo.

## Calendar deadlines

With the Calendar and People plugins, a todo with a due date appears as an all-day event in the calendars of the assigned people who have an account. It moves with the due date and disappears when the todo is done or closed. In your settings, choose the calendar it goes to.

## Reminders

With the People plugin and a mail server set up, the people a todo is assigned to get reminder mails: one mail for everything due at a time. By default one day before the due date, on the due date, every 7 days while overdue, and 7 days after the todo was created.

- You can switch your reminders off in your settings. An administrator can switch them off for a person or a people group.
- Each meeting type can switch the reminders of its todos on or off and use its own days, in the **Todo reminders** section of the meeting type's page. Whatever it does not set itself follows the instance settings. Everyone who manages the type can change this.

**One extra reminder:** `remind` sends one more mail at a time of your choice: `remind="2027-04-01 12:00"`, a date (at the usual send time), or an offset such as `+10h`, `+2d` or `+1w`. An offset counts from the moment the protocol first becomes a draft, not from when you type it. The editor offers to replace it with a fixed time. A time that has already passed sends nothing.

## Without the People plugin

Todos keep their status, dates, tags and history, but assignees are switched off: no "My todos", no reminders and no deadline events. The names stay in the text and work again when the plugin is enabled.

## Settings for administrators

- **Carried over into a new protocol:** which statuses the insert command takes along.
- **Reminders:** on or off, the days before the due date, the days after creation, the days between reminders of an overdue todo, and the time of day.
