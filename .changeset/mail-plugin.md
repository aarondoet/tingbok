---
"tingbok": minor
---

Added mail. Once a protocol is published, Tingbok sends its stored PDF by email to the recipients of its meeting type: the public version to public recipients, the internal version to internal ones. Recipients are email addresses, or people and people groups from the People plugin. Each meeting type has its own subject and body, in English or German (one of them is required, the other is optional), with the protocol's title, date and type available as variables.

Mail is sent only when an SMTP server is configured in the plugin's settings. The administration shows a delivery log with each mail's status, its last error, and a retry for failed mails; a test mail checks the settings. A mail is sent once per protocol version and recipient, even when the publication is delivered twice. A dry run logs the mails without sending them.
