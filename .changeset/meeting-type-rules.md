---
"tingbok": minor
---

Added rules to meeting types. A rule runs one action for each protocol of its type, at a set time: before or after the protocol's start, after it is published, or when it is created. Set an offset in minutes to shift the time. The action "Lock the agenda" locks a protocol's agenda once, and a plugin can stop the lock. Rules are checked every five minutes, so a change to a protocol's date or time can take up to five minutes to take effect.
