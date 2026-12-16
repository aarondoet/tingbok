---
"tingbok": minor
---

Added three hook points to the mail plugin for plugin authors. `builtin:mail/mail.before-queue` runs for each new mail before it is stored and may change its subject, text, HTML body or recipient, or veto it; a vetoed mail is not sent and the audit log records the reason. `builtin:mail/mail.sent` and `builtin:mail/mail.failed` run in the same transaction as the delivery status change; they carry the delivery and its context, but no address and no error text.
