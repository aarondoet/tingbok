---
"tingbok": patch
---

Fixed saving a meeting for everyone timing out on instances with many users: the calendar events of an everyone audience are now written in batches of users, in background jobs, instead of in one step while the meeting is saved.
