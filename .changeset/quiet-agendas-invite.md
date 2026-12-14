---
"tingbok": minor
---

Added invitations and agenda-lock notices to meeting rules. A meeting type's rules can now send the agenda to a list of recipients (email addresses, or people and people groups from the People plugin) when the rule fires. Each invitation has its own recipients, subject and body in English or German, and sends only the public version of the agenda, so no internal part leaves Tingbok. A separate agenda-lock notice is sent when the rule it sits on fires; a rule cannot yet fire at the moment the agenda is locked. In the rule editor, Preview shows the mail for a protocol without sending it, and Send a test to me sends it to your own address. Mails are queued once per rule run and recipient, so a rule that fires again sends nothing twice. Invitations do not have a calendar attachment yet.
