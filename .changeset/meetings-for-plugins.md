---
"tingbok": minor
---

Added webhook events for meetings: a protocol was planned, got another date or place, or was deleted before its meeting.

For plugin authors: `builtin:meetings` lists the coming meetings (`upcoming`), says whether minutes are approved (`approvalOf`), lets a plugin refuse an approval with a reason (`protocol.before-approve`) and has slots on its meetings and on the approval panel.
