# ADR 0087: Changing todos outside of protocols

- Status: accepted
- Date: 2026-12-27

## Context

The state of a todo came from the protocols alone: each occurrence overrides what it writes and inherits the rest. Between two meetings nobody could tick a todo off, and a plugin such as a chat bot had nowhere to write to, because a published protocol is not edited.

The owner decided (2026-12-27) that a todo's state can also be changed outside of a protocol, by people in the app and by plugins. New todos are still created only in a protocol, so that each one has a place in the minutes it came from.

## Decision

**A change is stored beside the protocols**, in the plugin's table `todo_change`: the todo, the fields it sets, when, and by whom. No protocol text is changed. The text of a todo cannot be changed this way; it stays the wording of the minutes.

**The newest entry counts, field by field.** What is compared is when a value was *written*, not the date of the meeting. The plugin keeps for each value of an occurrence the instant at which a compile first saw it, and a value that stays the same keeps its instant. So a todo that is ticked off today stays done although the agenda of the next meeting already lists it as open, and a line that somebody writes or changes afterwards counts again. Comparing with the date of the meeting was rejected: every change would lose against a prepared agenda.

**Who may.** Somebody the todo is assigned to, directly or through a group, may change its status. Whoever may edit the protocols of the todo's meeting type may change everything. A plugin acts with the rights of its caller, or as the system, which may always. `builtin:todos/todo.before-change` lets a plugin refuse.

**Who sees it.** A change belongs to the occurrence that was the latest when it was made. If that one is internal, or becomes internal later, only readers of the internal parts see the change and what follows from it.

**`create` writes into a protocol** that can still be edited: the one that is named, or the next one of the meeting type from today on. Without one it is refused with a reason.

## Consequences

- The table is a source of truth, not a projection: it is not rebuilt from the protocols and must be in every backup and in the instance's export. It is a data set of its own (`builtin:todos/changes`), so it also appears in disclosures.
- A todo's status can differ from the last protocol that mentions it. Its page lists the changes with name and time, so the difference is explained.
- Rows from before this change have no instants. A change outside of the protocols counts over their values.
- A line that is cut and pasted loses its todo for a moment. The changes of a deleted todo are therefore kept for a while before they are cleaned up.
- Two people who set the same value at the same moment leave two equal entries. That is harmless, and cheaper than a lock.
