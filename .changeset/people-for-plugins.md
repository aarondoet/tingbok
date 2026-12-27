---
"tingbok": minor
---

Added a read-only People page for everyone who may see the people directory: they can look up names, handles, kinds and groups, while email addresses, notes and everything that changes something stay with those who manage the people.

Added fields that plugins put on people, such as a phone number. They can be edited on the person's card and are part of the CSV files and of the export of a person's data. Plugins can also object to merging or forgetting somebody; an admin can go on with a recorded reason, a retention rule keeps the person.

For plugin authors: `builtin:people` can now change people, groups and memberships, lists the groups, and has slots on the cards of people and groups.
