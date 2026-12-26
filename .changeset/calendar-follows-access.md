---
"tingbok": patch
---

Fixed calendar events of meetings that kept their old recipients after the access lists of a meeting type were changed. The events of meetings from today on now follow: new readers receive them, and people who may no longer read the meeting type lose them. Past events stay as they are. Plugins can react to such a change with the new `type.access-changed` event.
