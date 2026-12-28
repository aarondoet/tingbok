---
title: Meeting types
order: 10
audience: admin
---

# Meeting types

A meeting type describes how a body meets: who may read and write its protocols, what the agenda looks like, and when it meets. Every protocol belongs to one meeting type. You find them under **Meeting types**.

## Who may change what

Administrators create and delete meeting types and edit their access lists. People with **Manage** access to a meeting type can change all its other settings.

## Creating a meeting type

Choose **New meeting type** and enter two names:

- The **name** is shown everywhere, for example "Board meeting".
- The **short name** has up to 16 letters, digits and hyphens, for example `BM`. It stands in each protocol as `type:` and at the start of the protocol's address.

Everything else follows on the settings page. Set the access lists first: until then, only administrators can write protocols of the type.

## Access

There are four lists of groups. The groups come from your organisation's sign-in and are compared exactly, including upper and lower case.

| List | Its groups may |
| --- | --- |
| Public | read published protocols and the public version |
| Internal | also read internal parts, the history and internal attachments |
| Editorial | also create, edit and publish protocols |
| Manage | also change the meeting type, unpublish and delete protocols, and change a locked agenda |

Each level includes the ones above it in the table. **An empty public list means that everyone who signs in may read the public version.** Administrators may always do everything.

**Read without signing in** is a separate switch. With it, the published protocols get public pages that anyone can open, always in the public version.

A changed list takes effect at once, also for people who have a protocol open. [Permissions](permissions.md) has the whole picture.

## Agenda

The agenda has a start and an end, such as "Opening" and "Any other business". A new protocol begins with both, and its own items go in between. An item can carry a text that is filled in as well. Changes apply to new protocols only.

## Fields

Fields are the details that the protocols of this type carry at the top, for example a location. Each has a key, a label in every language, a kind (text, number, date, person, choice and so on) and can be required. A required field that is empty blocks publishing. New meeting types start with a location and an author.

## Repeats

If the body meets regularly, set up the repeat: weekly or monthly, every so many weeks, on which days, and until when. The page shows the first dates. With the Meetings plugin enabled, the planned protocols are created some time ahead, 14 days by default.

The usual start and the usual length are the defaults for new protocols. All times are in the time zone of the instance.

## Rules

A rule does something once for each protocol at a set time: before or after the start, when the protocol is created, after it is published, or after the agenda is locked. Tingbok itself can **lock the agenda**. Plugins add more actions; the Mail plugin, for example, sends invitations. They can also add things a rule waits for. Such a rule can run several times for a protocol, once for each time it happens.

With a rule "before the start, 2880 minutes", the agenda is locked two days before the meeting. If the date of the protocol changes, the time of the rule moves along. A rule that has run does not run again for the same protocol.

If the time of a rule "before the start" has already passed, for example because the meeting was planned at short notice, the rule runs at once, but only until the meeting starts. A rule "after the start" waits until somebody has started the meeting, so a meeting that never took place triggers nothing.

When a plugin is switched off, the rules that need it stay and are marked as inactive. They run once the plugin is back on. When the plugin is no longer installed, choose something else for the rule or remove it.

## Search engines and PDF

**Search engines** sets whether the public pages of this type may be listed; see [Search engines and link previews](search-engines.md). **PDF template** chooses the look of the PDFs; see [PDF templates](publishing.md#pdf-templates).

## Deleting a meeting type

A meeting type can be deleted only while it has no protocols. Its settings and access lists are then gone; the audit log keeps what they were.
