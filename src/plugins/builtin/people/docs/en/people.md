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

The **People** and **Groups** pages in the navigation are for admins and everyone with the permission `builtin:people.manage`. Every signed-in user may pick people and groups in other plugins and sees names and handles, never email addresses or notes.

- **Archive** hides a person from suggestions, mail and active group members; documents that mention them still resolve. Another plugin may deny an archive (for example, someone who still owns open todos); the dialog then shows the reasons and lets you archive anyway with a recorded reason. **Restore** brings the person and their group memberships back.
- **Merge** two entries of the same person: the first entry redirects to the second, which keeps all references. A merge never rewrites a document and cannot be undone.
- **Link to an account** turns a guest or contact into a member of an account. The id and history stay.
- **Forget** removes email, note and language and replaces the name by the id. This cannot be undone and asks you to type the name.

Merge, link and forget are audited and ask for confirmation.

## Groups

A group has a handle, a name, an optional description and members with an optional **role** (for example `chair`). Groups contain people only, not other groups. A group can be expanded to its members, optionally filtered by role, with duplicates and merged people removed.

A member can also have a **vote weight**: a whole number from 1 to 1,000,000, for shares or several votes (enter 125/1000 as 125). Empty means 1. Attendance and motions use the weights of a meeting type's expected-members group for weighted vote categories.

## Settings

- **Create a member for every account** (`autoCreatePeople`, on by default).
- **Suggest guests in pickers and mentions** (`showGuestsInSuggestions`, on by default).

Other plugins can use a group as a setting: a text setting with the widget `people-group` shows a group picker.

## In the data export

An administrator's data export contains the data sets `people` and `groups` (with their members, roles and vote weights). The age of a person or group counts from when it was archived, or from when it was created while it is in use.
