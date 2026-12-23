---
"tingbok": minor
---

Added the approval of the minutes to meetings. Below a published protocol, its editors find an "Approval" panel: they mark the minutes as approved at a later meeting (a date, and optionally the protocol of that meeting), as approved by circulation (with a short reference), or link a motion of a later meeting, so that the minutes count as approved as soon as that motion is accepted. A badge under the protocol's title, also on the public page, shows "Not yet approved", the approval date or "Approved by circulation", and says when the published text has changed since it was approved. The link to the approving protocol is shown only to readers who may read it. Every change is recorded in the audit log, and webhooks can subscribe to the new "approval changed" event. To put "Approval of the previous minutes" on every agenda, add it to the meeting type's agenda before the protocol's own items.

For plugin authors: the new `protocol.badges` hook lets a plugin add short status badges under a protocol's title, on the protocol page and the public page (they also show without JavaScript), and the `protocol.view.footer` slot is now shown below the read-only view of a protocol. The meetings plugin exports `approveByCirculation`, and the motions plugin exports `decisionOf` and `motionsOfType`.
