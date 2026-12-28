---
"tingbok": patch
---

Fixed rules "before the start" of a meeting type, such as an invitation seven days before or the lock of the agenda two days before: they now run at their time, and no longer only when somebody starts the meeting. When the time has already passed, a rule runs at once while the meeting is still ahead, and never after its start. Rules "after the start" run only for meetings that somebody has started.

Upgrade: rules that are overdue for meetings still ahead run soon after the update. If a meeting type has a rule that sends invitations, these mails go out then. Remove such a rule before the update if you do not want that.
