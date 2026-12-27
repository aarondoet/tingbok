---
title: People
order: 10
audience: user
---

# People

The **People** plugin keeps the registry of everyone a meeting can mention: members, guests and contacts, and the **people groups** that other plugins use for mentions, attendance and mail. It is enabled by default.

## Who is in the registry

- **Members** are made automatically from user accounts: when someone signs in for the first time, and for every existing account when the plugin is enabled (a background job; running it again adds nothing). A member follows the account: name, email and language are refreshed when the account changes, unless an admin edited that field by hand. When the account is deleted, the member is archived.
- **Guests** and **contacts** are added by hand on the People page. A guest is somebody who takes part without an account; a contact is somebody who only needs to be reachable.
- Every person has an id such as `P-17`. A **handle** is optional, is unique across people and groups, and **cannot be changed**; to change it, archive the person and create a new one.

## What you can do (permission "Manage people and people groups")

The **People** and **Groups** pages in the navigation are where admins and everyone with the permission `builtin:people.manage` keep the registry. Every other signed-in user can look people up on the **People** page: names, handles, kinds and groups, and the fields a plugin opens to everyone. They never see email addresses, notes or languages and cannot change, import or export anything.

- **Archive** hides a person from suggestions, mail and active group members; documents that mention them still resolve. Another plugin may deny an archive (for example, someone who still owns open todos); the dialog then shows the reasons and lets you archive anyway with a recorded reason. The same goes for merging and forgetting. **Restore** brings the person and their group memberships back.
- **Merge** two entries of the same person: the first entry redirects to the second, which keeps all references. A merge never rewrites a document and cannot be undone.
- **Link to an account** turns a guest or contact into a member of an account. The id and history stay.
- **Forget** removes email, note, language and the fields of plugins, and replaces the name by the id. This cannot be undone and asks you to type the name.

Merge, link and forget are audited and ask for confirmation.

## Fields added by plugins

A plugin can add fields to people, such as a phone number. They are on the person's card, and you change them with **Edit**. Only those who manage the people see such a field, unless the plugin opens it to everyone who may read the directory.

The plugin keeps the values. While it is off the fields are missing from the card, the CSV files and the export of a person's data. When two people are merged, the remaining one keeps their own values and gets the other's where they have none. This takes a moment, as does removing the values of a forgotten person; a plugin that is off catches up when it is enabled again.

## Exporting a person's data

Anyone can ask you what you have stored about them, for example under the GDPR. **Export data** on the person's card downloads a ZIP file that you can hand over:

- `summary.md` lists the data in the person's language: the one on the card, else the one of their account, else yours.
- The folder `data` holds the same records in full, as JSON files, one per kind of data.
- `manifest.json` names the kinds of data and how many records each has.

It gathers what Tingbok and its plugins hold about the person, everyone who was merged into them and their accounts: the entry in the registry, group memberships, todos, motions, attendance, mails, the account with its settings, groups and sessions, calendar accounts, print jobs and audit log entries. Passwords and other secrets are never included.

**Before you hand it over, look through it.**

- **Other people** are removed: a group shows only this person's membership, and a todo only this person among the assignees. The summary says how many entries were removed. Free text, such as a note or the text of a todo, is not changed and can still name others.
- **Internal texts** are included only if you may read them yourself. Otherwise the record is there without its text, and the summary says how many texts were left out. Ask someone who may read them to export again if the person should get everything.
- **A plugin that cannot export its data** is named in the summary under "Not included".

The export does not contain the text of protocols and who wrote which part of it (including votes by name), the events of connected calendars and the choices for a calendar feed, API keys, the text of mails (their subject, address and state are included), mails to an address that is not linked to the person, and copies in calendars and backups.

A forgotten person cannot be exported. Only one export runs at a time. Each one is recorded in the audit log; the file itself is not kept on the server.

## Groups

A group has a handle, a name, an optional description and members with an optional **role** (for example `chair`). Groups contain people only, not other groups. A group can be expanded to its members, optionally filtered by role, with duplicates and merged people removed.

A member can also have a **vote weight**: a whole number from 1 to 1,000,000, for shares or several votes (enter 125/1000 as 125). Empty means 1. Attendance and motions use the weights of a meeting type's expected-members group for weighted vote categories.

## Import and export (CSV)

At the bottom of the **People** and **Groups** pages you can export the registry as a CSV file and import such a file. Choosing a file only checks it: a preview shows for every row whether it is new, changed, skipped or has an error. Nothing is saved until you press **Import**. Rows with errors are left out and the others are imported. Importing the same file again changes nothing.

The first row holds the column names, in any order. The import reads commas, semicolons and tabs as separators, and the encodings UTF-8, UTF-16 (with a byte order mark) and Windows-1252, so it reads what Excel and LibreOffice save. A file has at most 2000 rows and 256 KB; split a larger one.

**People:** `handle`, `name`, `kind` (`member`, `guest` or `contact`; empty means guest for a new person), `email`, `locale`, `note`, `reminders` (`yes` or `no`) and `archived`. Each field added by a plugin has a column too, such as `example:phone/phone`; export a file to see the names.

- A row is about the person with its **handle**, otherwise with its **email**. A row with neither is matched by the **exact name** (and kind, if given). If several people match, the row is an error; add a handle or an email.
- **An empty cell or a missing column keeps the stored value.** To clear a field, edit the person.
- A new **member** needs the email of an existing account. Changing a member's name, email or language counts as editing it by hand, so the account no longer refreshes that field.
- The import never changes a handle or a kind, and never archives, restores or removes anyone. Archived and forgotten people and rows marked as `archived` are skipped. A row about a merged person applies to the person they were merged into.

**Memberships:** `group` (the group's handle), `group_name`, `handle`, `email`, `name`, `role` and `weight`, one row per group and person.

- The person must exist already, so import the people first. They are found in the same way.
- Members are added, or get the new role and vote weight. **Nobody is removed.** A group that does not exist is created and needs a `group_name` in one of its rows; the name of an existing group is not changed.

The export has the same columns. It leaves out forgotten people and archived groups. A cell that a spreadsheet would run as a formula starts with an apostrophe, which the import removes. Imports and exports are recorded in the audit log. An exported file contains email addresses and notes, so keep it as safe as the registry itself.

## Settings

- **Create a member for every account** (`autoCreatePeople`, on by default).
- **Suggest guests in pickers and mentions** (`showGuestsInSuggestions`, on by default).

Other plugins can use a group as a setting: a text setting with the widget `people-group` shows a group picker.

## In the data export

An administrator's data export contains the data sets `people` (with the fields added by plugins) and `groups` (with their members, roles and vote weights). The age of a person or group counts from when it was archived, or from when it was created while it is in use.
