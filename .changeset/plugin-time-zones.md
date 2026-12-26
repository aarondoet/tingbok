---
"tingbok": patch
---

Fixed the time zones a plugin sets for a protocol, a meeting type or a user: calendar events, invitations, reminders and the times of attendance and motions used the time zone of the instance instead. For plugin authors, `ctx.time.getTimezone` now has a typed argument with the ids `protocolId`, `typeId` and `userId`.
