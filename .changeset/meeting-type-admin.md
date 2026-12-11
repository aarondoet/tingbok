---
"tingbok": minor
---

Added the meeting type admin: administrators create meeting types with a name and a short name, and each type has a page for its settings. The page sets whether a type may be read without signing in, whether search engines index it (or follow the instance's setting), its usual start and length, the agenda before and after a protocol's own items, its repeat, and its fields, with choice lists for fields that offer a choice. Administrators also choose who may read, edit, and manage each type by naming the groups of each level, and delete a type that has no protocols. Every change is recorded in the audit log, and a change to who may read a type takes effect on every instance at once.

Upgrade: none. A new meeting type gets a "location" and an "author" field to start with; change or remove them on its page.
