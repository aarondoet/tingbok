---
"tingbok": minor
---

Added attendance. Every protocol has an Attendance panel in its sidebar: tick the expected members of the meeting type, add people from the registry or guests by name, and set arrival and departure times, so a head count at any time is right. The attendance is written into the protocol's text as an `attendees` list, so it is kept with the protocol and its history. The Attendance statistics page shows, per person, the protocols they attended, their rate among the protocols with attendance recorded, and their first attendance, for each meeting type you may read internally. A guest whose name matches a person in the registry is hinted, never merged, and an entry for an archived person is hinted too; it still counts in the history.

Added a protocol sidebar, where plugins can add panels. It appears beside the protocol text on wide screens and below it on narrow ones, and only when a plugin adds a panel.

Changed: plugins' lint rules now run in the editors, in the quick fixes and when a protocol is published. Until now no plugin lint rule ran.

Upgrade: the Attendance plugin is enabled on the first start, like the other built-in plugins, and it needs the People plugin, which must stay enabled. Disabling People is refused while Attendance is enabled, so disable Attendance first if you want to turn People off.
